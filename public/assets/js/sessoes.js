// controla qual aba está ativa: "individual" ou "casal"
let abaAtualSessoes = "individual";

// controla quais cards de paciente/casal estão abertos (expandidos)
// guarda chaves no formato "individual-ID" ou "casal-ID"
let cardsAbertosSessoes = new Set();

// =========================
// CONTADORES — total / realizadas / agendadas de um registro
// (considera a 1ª Consulta + todas as sessões normais)
// =========================
function calcularContadoresSessao(registro) {

    const todos = [registro.consulta, ...(registro.sessoes || [])].filter(Boolean);

    const total = todos.length;
    const realizadas = todos.filter(s => s.status === "realizada").length;
    const agendadas = todos.filter(s => s.status === "agendada" || s.status === "andamento").length;

    return { total, realizadas, agendadas };
}

// =========================
// CONFLITO DE HORÁRIO — agora verifica pacientes E casais
// =========================
async function horarioJaOcupado(idAtual, data, hora) {

    const pacientes = JSON.parse(await window.storage.getItem("pacientes")) || [];
    const casais = JSON.parse(await window.storage.getItem("casais")) || [];

    const todos = [...pacientes, ...casais];

    for (let registro of todos) {

        if (registro.id == idAtual) continue;
        if (registro.alta || registro.excluido) continue; // quem teve alta ou está na lixeira não ocupa horário

        const nomeExibicao = registro.nomeCompleto
            || `${registro.p1NomeCompleto || "?"} e ${registro.p2NomeCompleto || "?"}`;

        // verifica conflito com a consulta inicial
        if (
            registro.consulta &&
            registro.consulta.data === data &&
            registro.consulta.hora === hora &&
            data !== "" &&
            hora !== ""
        ) {
            return nomeExibicao;
        }

        // verifica conflito com as sessões normais
        for (let s of (registro.sessoes || [])) {
            if (
                s.data === data &&
                s.hora === hora &&
                s.data !== "" &&
                s.hora !== ""
            ) {
                return nomeExibicao;
            }
        }
    }

    return null;
}

// =========================
// DATA E HORA: agora só mostradas aqui; marcar/remarcar é sempre pela
// janela "Agendar" (a mesma da visão Agenda) — uma ferramenta só.
// =========================
function celulaDataHora(s) {
    const data = s && s.data;
    if (/^\d{4}-\d{2}-\d{2}$/.test(data || "")) {
        return `<td class="data-hora-texto">${diaDaSemana(data)}, ${dataISOparaBR(data)}${s.hora ? ` às ${s.hora}` : ' <span class="sem-hora">(sem horário)</span>'}</td>`;
    }
    return `<td class="data-hora-texto vazio">sem data</td>`;
}

// "Agendar" quando a sessão ainda não tem data; "Remarcar" enquanto estiver
// Agendada ou quando foi Falta; "Editar data" quando já foi Realizada
// (corrige data/hora e continua Realizada). Demais situações: só Prontuário e Excluir.
function botaoAgendar(s, id, origem, tipo, index) {
    const marcado = s && /^\d{4}-\d{2}-\d{2}$/.test(s.data || "") && s.hora;
    const podeRemarcar = s && (s.status === "agendada" || s.status === "falta" || !s.status);
    const realizada = s && s.status === "realizada";
    if (marcado && !podeRemarcar && !realizada) return "";
    const idx = index === undefined ? "" : ` data-index="${index}"`;
    const texto = !marcado ? "Agendar" : realizada ? "Editar data" : "Remarcar";
    const icone = !marcado ? "ti-calendar-plus" : realizada ? "ti-calendar-cog" : "ti-calendar-repeat";
    return `<button class="btn-agendar-sessao ${marcado ? "" : "destaque"}" data-id="${id}" data-origem="${origem}" data-tipo="${tipo}"${idx}>
                    <i class="ti ${icone}"></i> ${texto}
                </button>`;
}

// =========================
// MONTA A TABELA DE SESSÕES DE UM REGISTRO (paciente OU casal)
// origem: "individual" | "casal"
// =========================
function montarLinhaConsulta(registro, origem) {

    const celaAtendido = origem === "casal"
        ? `<td><span class="badge-consulta" style="background-color:#eaf0e3;color:#5c7a48;">👥 Casal (ambos)</span></td>`
        : "";

    return `
        <tr class="linha-consulta">
            <td><span class="badge-consulta">📋 1ª Consulta</span></td>
            ${celaAtendido}
            ${celulaDataHora(registro.consulta)}
            <td class="duracao-texto">${Number(registro.consulta.duracao) || 50} min</td>

            <td>
                <select class="status"
                    data-tipo="consulta"
                    data-id="${registro.id}"
                    data-origem="${origem}">

                    <option value="agendada" ${registro.consulta.status === "agendada" ? "selected" : ""}>Agendada</option>
                    <option value="realizada" ${registro.consulta.status === "realizada" ? "selected" : ""}>Realizada</option>
                    <option value="falta" ${registro.consulta.status === "falta" ? "selected" : ""}>Falta</option>
                    <option value="cancelada" ${registro.consulta.status === "cancelada" ? "selected" : ""}>Cancelada</option>
                    <option value="andamento" ${registro.consulta.status === "andamento" ? "selected" : ""}>Em Andamento</option>
                </select>
            </td>

            <td>
                ${botaoAgendar(registro.consulta, registro.id, origem, "consulta")}
                <button class="btn-evolucao" data-id="${registro.id}" data-origem="${origem}">
                    Prontuário
                </button>
            </td>
        </tr>
    `;
}

function montarLinhaSessao(registro, sessao, i, origem) {

    if (!sessao.duracao) {
        sessao.duracao = 50;
    }

    // casal: quem vai é escolhido na janela "Agendar"; aqui só mostra o nome
    const nomeAtendido = sessao.atendido === "p1" ? (registro.p1NomeCompleto || "Pessoa 1")
        : sessao.atendido === "p2" ? (registro.p2NomeCompleto || "Pessoa 2")
        : sessao.atendido === "ambos" ? (registro.nomeCasal || "Os dois (casal)")
        : "";
    const celaAtendido = origem === "casal"
        ? `
            <td class="atendido-texto" data-atendido="${sessao.atendido || ""}">
                ${nomeAtendido ? escAg(nomeAtendido) : '<span class="vazio">a definir ao agendar</span>'}
            </td>
        `
        : "";

    return `
        <tr>
            <td>#${String(i + 1).padStart(3, "0")}</td>
            ${celaAtendido}

            ${celulaDataHora(sessao)}
            <td class="duracao-texto">${Number(sessao.duracao) || 50} min</td>

            <td>
                <select class="status"
                    data-id="${registro.id}"
                    data-index="${i}"
                    data-origem="${origem}">

                    <option value="agendada" ${sessao.status === "agendada" ? "selected" : ""}>Agendada</option>
                    <option value="realizada" ${sessao.status === "realizada" ? "selected" : ""}>Realizada</option>
                    <option value="falta" ${sessao.status === "falta" ? "selected" : ""}>Falta</option>
                    <option value="cancelada" ${sessao.status === "cancelada" ? "selected" : ""}>Cancelada</option>
                    <option value="andamento" ${sessao.status === "andamento" ? "selected" : ""}>Em Andamento</option>
                </select>
            </td>

            <td>
                ${botaoAgendar(sessao, registro.id, origem, "sessao", i)}
                <button class="btn-evolucao"
                    data-id="${registro.id}"
                    data-index="${i}"
                    data-origem="${origem}">
                    Prontuário
                </button>

                <button class="btn-excluir-sessao"
                    data-id="${registro.id}"
                    data-index="${i}"
                    data-origem="${origem}">
                    Excluir
                </button>
            </td>
        </tr>
    `;
}

// =========================
// BARRA "ADICIONAR SESSÕES" — fica no fim da tabela de cada paciente/casal.
// Só ACRESCENTA sessões novas no final; nunca mexe nas que já existem.
// =========================
function montarBarraAdicionarSessoes(registro, origem) {
    return `
        <div class="barra-adicionar-sessoes">
            <label>
                Adicionar
                <input type="number"
                    class="input-qtd-adicionar"
                    data-id-adicionar="${registro.id}"
                    data-origem-adicionar="${origem}"
                    value="1" min="1" max="50">
                sessão(ões)
            </label>
            <button class="btn-adicionar-sessoes"
                data-id="${registro.id}"
                data-origem="${origem}">
                <i class="ti ti-plus"></i> Adicionar sessões
            </button>
        </div>
    `;
}

// =========================
// SESSÕES - CONTROLE GERAL
// =========================
async function renderSessoes() {

    const container = document.getElementById("containerSessoes");
    let pacientes = JSON.parse(await window.storage.getItem("pacientes")) || [];
    let casais = JSON.parse(await window.storage.getItem("casais")) || [];

    if (pacientes.length === 0 && casais.length === 0) {
        container.innerHTML = `
            <div class="placeholder-sessoes">
                <h3>Nenhuma sessão registrada</h3>
                <p>Cadastre um paciente e adicione as sessões aqui nesta página.</p>
            </div>
        `;
        return;
    }

    let precisaSalvarPacientes = false;
    let precisaSalvarCasais = false;

    // garante a "1ª Consulta" e a duração padrão para todos os pacientes
    pacientes.forEach(paciente => {
        if (!paciente.consulta) {
            paciente.consulta = {
                data: paciente.dataCadastro || "",
                hora: "",
                duracao: 50,
                status: "agendada"
            };
            precisaSalvarPacientes = true;
        }
        if (!paciente.consulta.duracao) {
            paciente.consulta.duracao = 50;
        }
    });

    // garante a "1ª Consulta" automática para os casais também
    casais.forEach(casal => {
        if (!casal.consulta) {
            casal.consulta = {
                data: casal.dataCadastro || "",
                hora: "",
                duracao: 50,
                status: "agendada"
            };
            precisaSalvarCasais = true;
        }
        if (!casal.consulta.duracao) {
            casal.consulta.duracao = 50;
        }
    });

    if (precisaSalvarPacientes) {
        await window.storage.setItem("pacientes", JSON.stringify(pacientes));
    }
    if (precisaSalvarCasais) {
        await window.storage.setItem("casais", JSON.stringify(casais));
    }

    // ===== filtro de pesquisa por nome (paciente ou casal) =====
    const campoBusca = document.getElementById("pesquisaPaciente");
    const termoBusca = (campoBusca?.value || "").trim().toLowerCase();

    // quem já recebeu alta sai da tela de Sessões (fica na página "Altas")
    const pacientesAtivos = pacientes.filter(p => !p.alta);
    const casaisAtivos = casais.filter(c => !c.alta);

    const pacientesFiltrados = termoBusca
        ? pacientesAtivos.filter(p => (p.nomeCompleto || "").toLowerCase().includes(termoBusca))
        : pacientesAtivos;

    const casaisFiltrados = termoBusca
        ? casaisAtivos.filter(c =>
            (c.p1NomeCompleto || "").toLowerCase().includes(termoBusca) ||
            (c.p2NomeCompleto || "").toLowerCase().includes(termoBusca) ||
            (c.nomeCasal || "").toLowerCase().includes(termoBusca)
        )
        : casaisAtivos;

    container.innerHTML = "";

    // ===== aplica a aba ativa: só mostra o tipo selecionado =====
    const listaIndividuaisNaAba = abaAtualSessoes === "individual" ? pacientesFiltrados : [];
    const listaCasaisNaAba = abaAtualSessoes === "casal" ? casaisFiltrados : [];

    if (listaIndividuaisNaAba.length === 0 && listaCasaisNaAba.length === 0) {
        const semResultadoBusca = termoBusca !== "";

        const titulo = semResultadoBusca
            ? "Nenhum paciente encontrado"
            : (abaAtualSessoes === "casal" ? "Nenhum casal cadastrado" : "Nenhum paciente individual cadastrado");

        const texto = semResultadoBusca
            ? "Verifique se o nome digitado está correto."
            : "Cadastre um paciente e adicione as sessões aqui nesta página.";

        container.innerHTML = `
            <div class="placeholder-sessoes">
                <h3>${titulo}</h3>
                <p>${texto}</p>
            </div>
        `;
        return;
    }

    // ===== cards de pacientes individuais (comportamento igual ao original) =====
    listaIndividuaisNaAba.forEach(paciente => {

        let sessoes = paciente.sessoes || [];

        let sessoesHTML = montarLinhaConsulta(paciente, "individual");

        sessoes.forEach((sessao, i) => {
            sessoesHTML += montarLinhaSessao(paciente, sessao, i, "individual");
        });

        const chaveCard = `individual-${paciente.id}`;
        const aberto = cardsAbertosSessoes.has(chaveCard);
        const { total, realizadas, agendadas } = calcularContadoresSessao(paciente);

        container.innerHTML += `
            <div class="paciente-sessao-card">

                <div class="paciente-header" data-card-key="${chaveCard}">
                    <div class="titulo-paciente">
                        <h2>
                            ${paciente.nomeCompleto}
                            <span class="tipo-consulta ${paciente.tipoConsulta?.toLowerCase()}">
                                ${paciente.tipoConsulta || "-"}
                            </span>
                        </h2>
                        <small>📅 Início: ${paciente.dataCadastro ?? "-"}</small>
                    </div>

                    <div class="contadores-sessao">
                        <span class="contador-badge total">${total} sessõ${total === 1 ? "" : "es"}</span>
                        <span class="contador-badge realizada">${realizadas} realizada${realizadas === 1 ? "" : "s"}</span>
                        <span class="contador-badge agendada">${agendadas} agendada${agendadas === 1 ? "" : "s"}</span>
                        ${botaoDocumentosPaciente(paciente, "individual")}
                    </div>

                    <i class="ti ti-chevron-down seta-expandir-sessao ${aberto ? "aberta" : ""}"></i>
                </div>

                <div class="corpo-sessoes" style="display:${aberto ? "block" : "none"}">
                    <div class="tabela-wrapper">
                        <table class="tabela-sessoes">
                            <thead>
                                <tr>
                                    <th>Sessão</th>
                                    <th>Data e horário</th>
                                    <th>Duração</th>
                                    <th>Status</th>
                                    <th>Ação</th>
                                </tr>
                            </thead>

                            <tbody>
                                ${sessoesHTML}
                            </tbody>
                        </table>
                    </div>
                    ${montarBarraAdicionarSessoes(paciente, "individual")}
                </div>
            </div>
        `;
    });

    // ===== cards de casais (coluna extra "Atendido(a)") =====
    listaCasaisNaAba.forEach(casal => {

        let sessoes = casal.sessoes || [];

        let sessoesHTML = montarLinhaConsulta(casal, "casal");

        sessoes.forEach((sessao, i) => {
            sessoesHTML += montarLinhaSessao(casal, sessao, i, "casal");
        });

        const chaveCard = `casal-${casal.id}`;
        const aberto = cardsAbertosSessoes.has(chaveCard);
        const { total, realizadas, agendadas } = calcularContadoresSessao(casal);

        container.innerHTML += `
            <div class="paciente-sessao-card">

                <div class="paciente-header" data-card-key="${chaveCard}">
                    <div class="titulo-paciente">
                        <h2>
                            <i class="ti ti-users-group" style="color:#7a8e69"></i>
                            ${casal.nomeCasal || "?"}
                            <span class="tipo-consulta ${casal.tipoConsulta?.toLowerCase()}">
                                ${casal.tipoConsulta || "-"}
                            </span>
                        </h2>
                        <small>📅 Início: ${casal.dataCadastro ?? "-"}</small>
                    </div>

                    <div class="contadores-sessao">
                        <span class="contador-badge total">${total} sessõ${total === 1 ? "" : "es"}</span>
                        <span class="contador-badge realizada">${realizadas} realizada${realizadas === 1 ? "" : "s"}</span>
                        <span class="contador-badge agendada">${agendadas} agendada${agendadas === 1 ? "" : "s"}</span>
                        ${botaoDocumentosPaciente(casal, "casal")}
                    </div>

                    <i class="ti ti-chevron-down seta-expandir-sessao ${aberto ? "aberta" : ""}"></i>
                </div>

                <div class="corpo-sessoes" style="display:${aberto ? "block" : "none"}">
                    <div class="tabela-wrapper">
                        <table class="tabela-sessoes">
                            <thead>
                                <tr>
                                    <th>Sessão</th>
                                    <th>Atendido(a)</th>
                                    <th>Data e horário</th>
                                    <th>Duração</th>
                                    <th>Status</th>
                                    <th>Ação</th>
                                </tr>
                            </thead>

                            <tbody>
                                ${sessoesHTML}
                            </tbody>
                        </table>
                    </div>
                    ${montarBarraAdicionarSessoes(casal, "casal")}
                </div>
            </div>
        `;
    });
}

// =========================
// STATUS AUTOMÁTICO
// =========================

async function atualizarStatusAutomatico() {

    let pacientes = JSON.parse(await window.storage.getItem("pacientes")) || [];
    let casais = JSON.parse(await window.storage.getItem("casais")) || [];

    const agora = new Date();
    let alterouPacientes = false;
    let alterouCasais = false;

    function calcularNovoStatus(item) {
        if (!item.data || !item.hora) return null;
        if (item.status === "cancelada" || item.status === "falta") return null; // respeita status manual

        const duracao = Number(item.duracao) || 60;
        const inicio = new Date(`${item.data}T${item.hora}`);
        const fim = new Date(inicio);
        fim.setMinutes(fim.getMinutes() + duracao);

        if (agora < inicio) return "agendada";
        if (agora >= inicio && agora < fim) return "andamento";
        return "realizada";
    }

    pacientes.forEach(paciente => {

        if (paciente.consulta) {
            const novoStatus = calcularNovoStatus(paciente.consulta);
            if (novoStatus && paciente.consulta.status !== novoStatus) {
                paciente.consulta.status = novoStatus;
                alterouPacientes = true;
            }
        }

        (paciente.sessoes || []).forEach(sessao => {
            const novoStatus = calcularNovoStatus(sessao);
            if (novoStatus && sessao.status !== novoStatus) {
                sessao.status = novoStatus;
                alterouPacientes = true;
            }
        });

    });

    casais.forEach(casal => {

        if (casal.consulta) {
            const novoStatus = calcularNovoStatus(casal.consulta);
            if (novoStatus && casal.consulta.status !== novoStatus) {
                casal.consulta.status = novoStatus;
                alterouCasais = true;
            }
        }

        (casal.sessoes || []).forEach(sessao => {
            const novoStatus = calcularNovoStatus(sessao);
            if (novoStatus && sessao.status !== novoStatus) {
                sessao.status = novoStatus;
                alterouCasais = true;
            }
        });

    });

    if (alterouPacientes) {
        await window.storage.setItem("pacientes", JSON.stringify(pacientes));
    }
    if (alterouCasais) {
        await window.storage.setItem("casais", JSON.stringify(casais));
    }
}

// =========================
// SALVAR DATA / HORA / STATUS / DURAÇÃO
// =========================

document.addEventListener("input", async (e) => {

    // o select "Atendido(a)" é salvo só pelo listener de "change" lá embaixo.
    // Se este listener também rodar para ele, os dois leem a lista ao mesmo tempo
    // e este (que é mais lento por checar conflito de horário) grava por último
    // a versão SEM o atendido — e o nome escolhido some ao sair da tela.
    if (e.target.classList.contains("input-atendido")) return;

    // campo de quantidade da barra "Adicionar sessões" não é dado de sessão
    if (e.target.classList.contains("input-qtd-adicionar")) return;

    const origem = e.target.dataset.origem === "casal" ? "casal" : "individual";
    const chave = origem === "casal" ? "casais" : "pacientes";

    let lista = JSON.parse(await window.storage.getItem(chave)) || [];

    const id = e.target.dataset.id;
    const tipo = e.target.dataset.tipo; // "consulta" quando é a 1ª consulta

    const registro = lista.find(r => r.id == id);
    if (!registro) return;

    // ===== edição da 1ª consulta (individual ou casal) =====
    if (tipo === "consulta") {

        if (!registro.consulta) registro.consulta = {};
        if (!registro.consulta.duracao) registro.consulta.duracao = 50;

        if (e.target.classList.contains("input-data")) {
            registro.consulta.data = e.target.value;
        }

        if (e.target.classList.contains("input-horario")) {
            registro.consulta.hora = e.target.value;
        }

        if (e.target.classList.contains("input-duracao")) {
            registro.consulta.duracao = Number(e.target.value);
        }

        if (e.target.classList.contains("status")) {
            registro.consulta.status = e.target.value;
        }

        const data = registro.consulta.data;
        const hora = registro.consulta.hora;

        // mudar só a situação não mexe no horário (a checagem de choque é da janela "Agendar")
        if (data && hora && !e.target.classList.contains("status")) {

            const conflito = await horarioJaOcupado(id, data, hora);

            if (conflito) {

                mostrarMensagem(
                    `Horário já ocupado por ${conflito}`,
                    "warning"
                );

                registro.consulta.hora = "";

                await window.storage.setItem(chave, JSON.stringify(lista));
                renderSessoes();
                return;
            }
        }

        await window.storage.setItem(chave, JSON.stringify(lista));
        if (e.target.classList.contains("status")) renderSessoes();
        return;
    }

    // ===== edição de sessões normais =====

    const index = e.target.dataset.index;

    if (!registro.sessoes) registro.sessoes = [];

    if (!registro.sessoes[index]) {
        registro.sessoes[index] = {};
    }

    if (!registro.sessoes[index].duracao) {
        registro.sessoes[index].duracao = 60;
    }

    if (e.target.classList.contains("input-data")) {
        registro.sessoes[index].data = e.target.value;
    }

    if (e.target.classList.contains("input-horario")) {
        registro.sessoes[index].hora = e.target.value;
    }

    if (e.target.classList.contains("input-duracao")) {
        registro.sessoes[index].duracao = Number(e.target.value);
    }

    const data = registro.sessoes[index].data;
    const hora = registro.sessoes[index].hora;

    // mudar só a situação não mexe no horário (a checagem de choque é da janela "Agendar")
    if (data && hora && !e.target.classList.contains("status")) {

        const conflito = await horarioJaOcupado(id, data, hora);

        if (conflito) {

            mostrarMensagem(
                `Horário já ocupado por ${conflito}`,
                "warning"
            );

            registro.sessoes[index].hora = "";

            await window.storage.setItem(chave, JSON.stringify(lista));
            renderSessoes();
            return;
        }
    }

    if (e.target.classList.contains("status")) {
        registro.sessoes[index].status = e.target.value;
    }

    await window.storage.setItem(chave, JSON.stringify(lista));
    if (e.target.classList.contains("status")) renderSessoes();
});

// =========================
// AGENDAR / REMARCAR (mesma janela da visão Agenda)
// =========================
document.addEventListener("click", async (e) => {
    const botao = e.target.closest(".btn-agendar-sessao");
    if (!botao) return;
    const origem = botao.dataset.origem === "casal" ? "casal" : "individual";
    cardsAbertosSessoes.clear();
    cardsAbertosSessoes.add(`${origem}-${botao.dataset.id}`);
    await abrirJanelaAgendar({
        alvo: {
            origem,
            id: botao.dataset.id,
            tipo: botao.dataset.tipo === "consulta" ? "consulta" : "sessao",
            index: botao.dataset.index === undefined ? undefined : Number(botao.dataset.index)
        }
    });
});

// =========================
// ATENDIDO(A) — só existe para sessões de casal (quem vai naquele dia)
// =========================
document.addEventListener("change", async (e) => {

    if (e.target.classList.contains("input-atendido")) {

        const id = e.target.dataset.id;
        const index = e.target.dataset.index;

        let casais = JSON.parse(await window.storage.getItem("casais")) || [];
        const casal = casais.find(c => c.id == id);
        if (!casal) return;

        if (!Array.isArray(casal.sessoes)) casal.sessoes = [];
        if (!casal.sessoes[index]) casal.sessoes[index] = {};
        casal.sessoes[index].atendido = e.target.value; // "p1" ou "p2"

        await window.storage.setItem("casais", JSON.stringify(casais));
    }
});

// =========================
// PRONTUÁRIO
// =========================

document.addEventListener("click", async function (event) {

    if (!event.target.classList.contains("btn-evolucao")) return;

    const id = event.target.dataset.id;
    const origem = event.target.dataset.origem === "casal" ? "casal" : "individual";

    // a linha da 1ª Consulta nunca tem data-index (só as sessões numeradas têm)
    const ehConsulta = event.target.dataset.index === undefined;

    // sessão de paciente individual
    if (origem === "individual") {
        guardarEstadoSessoes(`individual-${id}`);
        window.location.href = `evolucao.html?id=${id}${ehConsulta ? "&tipo=consulta" : `&sessao=${event.target.dataset.index}`}&voltar=sessoes`;
        return;
    }

    // 1ª Consulta do casal: registro conjunto, sem seleção de "atendido"
    if (ehConsulta) {
        guardarEstadoSessoes(`casal-${id}`);
        window.location.href = `evolucao.html?id=${id}&origem=casal&tipo=consulta&voltar=sessoes`;
        return;
    }

    // sessão normal de casal: descobre para quem é essa sessão específica
    const linha = event.target.closest("tr");
    const celulaAtendido = linha ? linha.querySelector("[data-atendido]") : null;
    const atendido = celulaAtendido ? celulaAtendido.dataset.atendido : "";

    if (!atendido) {
        mostrarMensagem(
            "Clique em Agendar/Remarcar e escolha quem vai ser atendido nesta sessão antes de abrir o prontuário.",
            "warning"
        );
        return;
    }

    const casais = JSON.parse(await window.storage.getItem("casais")) || [];
    const casal = casais.find(c => c.id == id);

    const nomePessoa = atendido === "p1"
        ? (casal?.p1NomeCompleto || "Pessoa 1")
        : (casal?.p2NomeCompleto || "Pessoa 2");

    guardarEstadoSessoes(`casal-${id}`);
    window.location.href =
        `evolucao.html?id=${id}&origem=casal&pessoa=${atendido}&nome=${encodeURIComponent(nomePessoa)}&sessao=${event.target.dataset.index}&voltar=sessoes`;
});

// =========================
// VOLTAR DO PRONTUÁRIO NO MESMO PACIENTE
// Antes de abrir o prontuário, guarda onde a pessoa estava (aba, pesquisa,
// qual paciente estava aberto e a posição da tela). Ao voltar, a tela de
// Sessões reabre exatamente nesse paciente, sem precisar procurar de novo.
// =========================
const CHAVE_ESTADO_SESSOES = "estadoTelaSessoes";

function guardarEstadoSessoes(chaveCard) {
    try {
        sessionStorage.setItem(CHAVE_ESTADO_SESSOES, JSON.stringify({
            aba: abaAtualSessoes,
            busca: document.getElementById("pesquisaPaciente")?.value || "",
            cardAberto: chaveCard,
            scrollY: window.scrollY,
            guardadoEm: Date.now()
        }));
    } catch (e) { /* se não conseguir guardar, só não restaura */ }
}

// lê o estado guardado (e já apaga, para não reabrir sozinho depois)
function lerEstadoSessoes() {
    try {
        const estado = JSON.parse(sessionStorage.getItem(CHAVE_ESTADO_SESSOES) || "null");
        sessionStorage.removeItem(CHAVE_ESTADO_SESSOES);
        // só vale se a pessoa voltou do prontuário nas últimas 12 horas
        if (!estado || Date.now() - (estado.guardadoEm || 0) > 12 * 60 * 60 * 1000) return null;
        return estado;
    } catch (e) {
        return null;
    }
}

function aplicarEstadoSessoesAntesDeRenderizar(estado) {
    if (!estado) return;

    if (estado.aba === "individual" || estado.aba === "casal") {
        abaAtualSessoes = estado.aba;
        document.querySelectorAll(".tab-tipo").forEach((b) => {
            b.classList.toggle("ativa", b.dataset.tipo === abaAtualSessoes);
        });
    }

    const campoBusca = document.getElementById("pesquisaPaciente");
    if (campoBusca) campoBusca.value = estado.busca || "";

    cardsAbertosSessoes.clear();
    if (estado.cardAberto) cardsAbertosSessoes.add(estado.cardAberto);
}

function rolarAtePacienteAberto(estado) {
    if (!estado || !estado.cardAberto) return;

    const header = document.querySelector(`.paciente-header[data-card-key="${estado.cardAberto}"]`);
    const card = header ? header.closest(".paciente-sessao-card") : null;
    if (!card) return;

    card.scrollIntoView({ behavior: "auto", block: "start" });
    card.classList.add("card-voltou");
    setTimeout(() => card.classList.remove("card-voltou"), 2500);
}

// =========================
// ADICIONAR SESSÕES — acrescenta N sessões vazias no FINAL da lista.
// Lê a lista mais recente do storage e só usa push: as sessões que já
// existem (datas, status, prontuários) ficam exatamente como estão.
// =========================
document.addEventListener("click", async (e) => {

    const botao = e.target.closest(".btn-adicionar-sessoes");
    if (!botao) return;

    const id = botao.dataset.id;
    const origem = botao.dataset.origem === "casal" ? "casal" : "individual";
    const chave = origem === "casal" ? "casais" : "pacientes";

    const barra = botao.closest(".barra-adicionar-sessoes");
    const campoQtd = barra ? barra.querySelector(".input-qtd-adicionar") : null;
    const quantidade = Math.floor(Number(campoQtd ? campoQtd.value : 1));

    if (!Number.isFinite(quantidade) || quantidade < 1) {
        mostrarMensagem("Informe uma quantidade de pelo menos 1 sessão.", "warning");
        return;
    }
    if (quantidade > 50) {
        mostrarMensagem("Adicione no máximo 50 sessões por vez.", "warning");
        return;
    }

    botao.disabled = true;

    try {
        let lista = JSON.parse(await window.storage.getItem(chave)) || [];
        const registro = lista.find(r => r.id == id);
        if (!registro) return;

        if (!Array.isArray(registro.sessoes)) registro.sessoes = [];

        for (let i = 0; i < quantidade; i++) {
            const nova = { data: "", hora: "", duracao: 50, status: "agendada" };
            if (origem === "casal") nova.atendido = "";
            registro.sessoes.push(nova);
        }

        await window.storage.setItem(chave, JSON.stringify(lista));

        // mantém o card aberto depois de redesenhar
        cardsAbertosSessoes.clear();
        cardsAbertosSessoes.add(`${origem}-${id}`);
        await renderSessoes();

        mostrarMensagem(
            quantidade === 1 ? "1 sessão adicionada!" : `${quantidade} sessões adicionadas!`,
            "success"
        );
    } finally {
        botao.disabled = false;
    }
});

// =========================
// EXCLUIR SESSÃO
// =========================

document.addEventListener("click", async (e) => {

    if (e.target.classList.contains("btn-excluir-sessao")) {

        const resposta = await mostrarConfirmacao(
            "Deseja realmente excluir esta sessão?"
        );

        if (!resposta.isConfirmed) {
            return;
        }

        const id = e.target.dataset.id;
        const index = e.target.dataset.index;
        const origem = e.target.dataset.origem === "casal" ? "casal" : "individual";
        const chave = origem === "casal" ? "casais" : "pacientes";

        let lista = JSON.parse(await window.storage.getItem(chave)) || [];

        const registro = lista.find(r => r.id == id);

        if (!registro) return;

        registro.sessoes.splice(index, 1);

        await window.storage.setItem(chave, JSON.stringify(lista));

        renderSessoes();

        mostrarMensagem(
            "Sessão excluída com sucesso!",
            "success"
        );
    }
});

// =========================
// EXPANDIR / RECOLHER CARD DO PACIENTE (mostra a tabela só quando clicado)
// =========================
document.addEventListener("click", (e) => {

    // o botão "Documentos" fica dentro do cabeçalho, mas não abre/fecha o card
    if (e.target.closest(".btn-docs-paciente")) return;

    const header = e.target.closest(".paciente-header");
    if (!header) return;

    const chaveCard = header.dataset.cardKey;
    if (!chaveCard) return;

    const jaEstavaAberto = cardsAbertosSessoes.has(chaveCard);

    // fecha todos os cards abertos (comportamento tipo "sanfona")
    cardsAbertosSessoes.clear();

    // se o clicado já estava aberto, deixa fechado; senão, abre só ele
    if (!jaEstavaAberto) {
        cardsAbertosSessoes.add(chaveCard);
    }

    renderSessoes();
});

// =========================
// ABAS — Individual / Casal
// =========================
document.querySelectorAll(".tab-tipo").forEach((botao) => {
    botao.addEventListener("click", () => {
        if (botao.dataset.tipo === abaAtualSessoes) return;

        abaAtualSessoes = botao.dataset.tipo;

        document.querySelectorAll(".tab-tipo").forEach((b) => b.classList.remove("ativa"));
        botao.classList.add("ativa");

        renderSessoes();
    });
});

async function iniciarSessoes() {
    const estadoAnterior = lerEstadoSessoes();
    aplicarEstadoSessoesAntesDeRenderizar(estadoAnterior);

    await atualizarStatusAutomatico();
    await renderSessoes();

    rolarAtePacienteAberto(estadoAnterior);
}

iniciarSessoes();

// =========================
// PESQUISA DE PACIENTE
// =========================

document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "pesquisaPaciente") {
        renderSessoes();
    }
});

setInterval(async () => {
    await atualizarStatusAutomatico();
    await renderSessoes();
    if (typeof renderAgenda === "function") await renderAgenda();
}, 60000);