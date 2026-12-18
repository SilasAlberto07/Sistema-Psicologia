// ═══════════════════════════════════════════════
// AGENDAMENTO — peça única usada pela página Sessões
// (visão "Agenda" e visão "Por paciente").
//  • abrirJanelaAgendar(): marca/remarca um horário
//  • abrirJanelaAtendimento(): o que fazer com um atendimento já marcado
// Grava sempre no próprio paciente/casal (consulta ou sessão numerada).
// Quem ainda não tem cadastro fica na lista "agendaAvulsa".
// Nada existente é apagado: só data/hora/duração/situação da sessão escolhida.
// ═══════════════════════════════════════════════

const CHAVE_AVULSOS = "agendaAvulsa";
const DURACOES = [30, 45, 50, 60, 75, 90, 120];
const NOMES_SITUACAO = { agendada: "Agendada", realizada: "Realizada", falta: "Falta", cancelada: "Cancelada", andamento: "Em andamento" };

// avisa as telas (visão Agenda e Por paciente) que algo mudou
function avisarMudancaAgenda() {
    document.dispatchEvent(new CustomEvent("agenda-mudou"));
}

function escAg(t) {
    return String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function ehDataISO(d) {
    return /^\d{4}-\d{2}-\d{2}$/.test(d || "");
}

function dataISOparaBR(d) {
    if (!ehDataISO(d)) return "";
    const [a, m, dia] = d.split("-");
    return `${dia}/${m}/${a}`;
}

function diaDaSemana(d) {
    if (!ehDataISO(d)) return "";
    const [a, m, dia] = d.split("-").map(Number);
    return ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"][new Date(a, m - 1, dia).getDay()];
}

function somarDias(d, dias) {
    const [a, m, dia] = d.split("-").map(Number);
    const dt = new Date(a, m - 1, dia + dias);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function minutos(hora) {
    const [h, m] = String(hora || "").split(":").map(Number);
    return Number.isFinite(h) ? h * 60 + (m || 0) : null;
}

function hojeISOAg() {
    const h = new Date();
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`;
}

async function lerListaAg(chave) {
    try { return JSON.parse(await window.storage.getItem(chave)) || []; } catch (e) { return []; }
}

function gerarIdAvulso() {
    return `AV${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
}

function nomeDoRegistro(r, origem) {
    // sem espaços sobrando no começo/fim (cadastro com espaço antes do nome)
    const t = (v) => String(v || "").trim();
    if (origem === "casal") return t(r.nomeCasal) || `${t(r.p1NomeCompleto) || "?"} e ${t(r.p2NomeCompleto) || "?"}`;
    return t(r.nomeCompleto) || "-";
}

// =========================
// TODOS OS ATENDIMENTOS (para a Agenda e para checar conflito)
// =========================
async function listarAtendimentos() {
    const pacientes = await lerListaAg("pacientes");
    const casais = await lerListaAg("casais");
    const avulsos = await lerListaAg(CHAVE_AVULSOS);
    const lista = [];

    function adicionar(reg, origem, sessao, tipo, index) {
        if (!sessao || !ehDataISO(sessao.data)) return;
        if (reg.alta && sessao.status !== "realizada") return;
        let nome = nomeDoRegistro(reg, origem);
        if (origem === "casal" && tipo === "sessao") {
            if (sessao.atendido === "p1") nome = reg.p1NomeCompleto || "Pessoa 1";
            if (sessao.atendido === "p2") nome = reg.p2NomeCompleto || "Pessoa 2";
        }
        lista.push({
            origem, id: reg.id, tipo, index,
            nome: origem === "casal" ? `${nome} (Casal)` : nome,
            data: sessao.data, hora: (sessao.hora || "").trim(),
            duracao: Number(sessao.duracao) || 50,
            status: sessao.status || "agendada",
            numero: tipo === "consulta" ? "1ª Consulta" : `Sessão ${String(index + 1).padStart(3, "0")}`,
            totalSessoes: (reg.sessoes || []).length
        });
    }

    pacientes.forEach((p) => {
        if (p.excluido) return;
        adicionar(p, "individual", p.consulta, "consulta");
        (p.sessoes || []).forEach((s, i) => adicionar(p, "individual", s, "sessao", i));
    });
    casais.forEach((c) => {
        if (c.excluido) return;
        adicionar(c, "casal", c.consulta, "consulta");
        (c.sessoes || []).forEach((s, i) => adicionar(c, "casal", s, "sessao", i));
    });
    avulsos.forEach((a) => {
        if (!ehDataISO(a.data)) return;
        lista.push({
            origem: "avulso", id: a.id, tipo: "avulso",
            nome: a.nome || "-", telefone: a.telefone || "", obs: a.obs || "",
            data: a.data, hora: (a.hora || "").trim(), duracao: Number(a.duracao) || 50,
            status: a.status || "agendada", numero: "Sem cadastro"
        });
    });
    return lista;
}

function mesmoAtendimento(a, alvo) {
    if (!alvo) return false;
    return a.origem === alvo.origem && String(a.id) === String(alvo.id) && a.tipo === alvo.tipo
        && (a.tipo !== "sessao" || Number(a.index) === Number(alvo.index));
}

// quem já ocupa [hora, hora+duração) naquele dia (cancelados e faltas não ocupam)
function conflitosNoHorario(todos, data, hora, duracao, ignorar = []) {
    const ini = minutos(hora);
    if (!ehDataISO(data) || ini === null) return [];
    const fim = ini + (Number(duracao) || 50);
    return todos.filter((a) => {
        if (a.data !== data || !a.hora) return false;
        if (a.status === "cancelada" || a.status === "falta") return false;
        if (ignorar.some((alvo) => mesmoAtendimento(a, alvo))) return false;
        const aIni = minutos(a.hora);
        const aFim = aIni + a.duracao;
        return ini < aFim && aIni < fim;
    });
}

// =========================
// QUAL SESSÃO RECEBE O HORÁRIO
// 1ª Consulta se ainda não tem horário; senão a próxima sessão sem data;
// se não houver nenhuma vazia, cria uma sessão nova no fim.
// =========================
function consultaLivre(reg) {
    const c = reg.consulta;
    return !c || ((!c.hora || !ehDataISO(c.data)) && c.status !== "realizada");
}

function sessaoLivre(s) {
    return s && (!ehDataISO(s.data) || !s.hora) && s.status !== "realizada" && s.status !== "cancelada";
}

function escolherAlvo(reg, origem) {
    if (consultaLivre(reg)) return { origem, id: reg.id, tipo: "consulta" };
    const i = (reg.sessoes || []).findIndex(sessaoLivre);
    if (i >= 0) return { origem, id: reg.id, tipo: "sessao", index: i };
    return { origem, id: reg.id, tipo: "sessao", index: (reg.sessoes || []).length, nova: true };
}

function proximasLivres(reg, alvo) {
    const sessoes = reg.sessoes || [];
    const inicio = alvo.tipo === "consulta" ? 0 : Number(alvo.index) + 1;
    const lista = [];
    for (let i = inicio; i < sessoes.length; i++) if (sessaoLivre(sessoes[i])) lista.push(i);
    return lista;
}

function descreverAlvo(reg, alvo) {
    if (alvo.tipo === "consulta") return "a <b>1ª Consulta</b>";
    const total = (reg.sessoes || []).length;
    if (alvo.nova) return `uma <b>sessão nova (#${String(alvo.index + 1).padStart(3, "0")})</b>, porque não há sessão sem data`;
    return `a <b>Sessão #${String(alvo.index + 1).padStart(3, "0")}</b> de ${total}`;
}

// =========================
// GRAVAR
// =========================
async function gravarHorarios(origem, id, itens) {
    // itens: [{ tipo, index, nova, data, hora, duracao }]
    const chave = origem === "casal" ? "casais" : "pacientes";
    const lista = await lerListaAg(chave);
    const reg = lista.find((r) => String(r.id) === String(id));
    if (!reg) throw new Error("Paciente não encontrado");
    if (!Array.isArray(reg.sessoes)) reg.sessoes = [];

    itens.forEach((it) => {
        let alvo;
        if (it.tipo === "consulta") {
            if (!reg.consulta) reg.consulta = { status: "agendada" };
            alvo = reg.consulta;
        } else {
            if (it.nova || !reg.sessoes[it.index]) {
                const nova = { data: "", hora: "", duracao: 50, status: "agendada" };
                if (origem === "casal") nova.atendido = "";
                reg.sessoes.push(nova);
                alvo = reg.sessoes[reg.sessoes.length - 1];
            } else {
                alvo = reg.sessoes[it.index];
            }
        }
        alvo.data = it.data;
        alvo.hora = it.hora;
        alvo.duracao = Number(it.duracao) || 50;
        // casal: quem vai nesta sessão (p1, p2 ou ambos) — a 1ª Consulta é sempre do casal junto
        if (origem === "casal" && it.tipo !== "consulta" && it.atendido) alvo.atendido = it.atendido;
        if (!alvo.status || alvo.status === "cancelada" || alvo.status === "falta") alvo.status = "agendada";
    });

    await window.storage.setItem(chave, JSON.stringify(lista));
}

async function alterarAtendimento(item, mudar) {
    if (item.origem === "avulso") {
        const lista = await lerListaAg(CHAVE_AVULSOS);
        const a = lista.find((x) => String(x.id) === String(item.id));
        if (!a) return;
        mudar(a);
        await window.storage.setItem(CHAVE_AVULSOS, JSON.stringify(lista));
        return;
    }
    const chave = item.origem === "casal" ? "casais" : "pacientes";
    const lista = await lerListaAg(chave);
    const reg = lista.find((r) => String(r.id) === String(item.id));
    if (!reg) return;
    const s = item.tipo === "consulta" ? reg.consulta : (reg.sessoes || [])[item.index];
    if (!s) return;
    mudar(s);
    await window.storage.setItem(chave, JSON.stringify(lista));
}

// =========================
// JANELA "AGENDAR"
// opcoes: { data, hora, alvo }   alvo = { origem, id, tipo, index } (Agendar/Remarcar de uma sessão)
//                                ou { origem: "avulso", id } para remarcar quem não tem cadastro
// =========================
async function abrirJanelaAgendar(opcoes = {}) {
    const pacientes = (await lerListaAg("pacientes")).filter((p) => !p.excluido && !p.alta);
    const casais = (await lerListaAg("casais")).filter((c) => !c.excluido && !c.alta);
    const avulsos = await lerListaAg(CHAVE_AVULSOS);
    const todos = await listarAtendimentos();

    const fixo = opcoes.alvo || null;
    let avulsoFixo = null;
    let regFixo = null;
    if (fixo && fixo.origem === "avulso") avulsoFixo = avulsos.find((a) => String(a.id) === String(fixo.id)) || null;
    else if (fixo) regFixo = (fixo.origem === "casal" ? casais : pacientes).find((r) => String(r.id) === String(fixo.id))
        || (await lerListaAg(fixo.origem === "casal" ? "casais" : "pacientes")).find((r) => String(r.id) === String(fixo.id)) || null;

    // valores iniciais
    let dataIni = opcoes.data || "";
    let horaIni = opcoes.hora || "";
    let duracaoIni = 50;
    if (regFixo) {
        const s = fixo.tipo === "consulta" ? regFixo.consulta : (regFixo.sessoes || [])[fixo.index];
        if (s) {
            if (!dataIni && ehDataISO(s.data)) dataIni = s.data;
            if (!horaIni && s.hora) horaIni = s.hora;
            duracaoIni = Number(s.duracao) || 50;
        }
    }
    if (avulsoFixo) {
        dataIni = dataIni || avulsoFixo.data || "";
        horaIni = horaIni || avulsoFixo.hora || "";
        duracaoIni = Number(avulsoFixo.duracao) || 50;
    }
    if (!dataIni) dataIni = hojeISOAg();

    // sessão já Realizada: só corrige data/hora (continua Realizada, sem repetir)
    const sessaoFixa = regFixo ? (fixo.tipo === "consulta" ? regFixo.consulta : (regFixo.sessoes || [])[fixo.index]) : null;
    const editandoRealizada = !!(sessaoFixa && sessaoFixa.status === "realizada");

    const remarcando = !!((regFixo && (() => {
        const s = fixo.tipo === "consulta" ? regFixo.consulta : (regFixo.sessoes || [])[fixo.index];
        return s && ehDataISO(s.data) && s.hora;
    })()) || (avulsoFixo && avulsoFixo.hora));

    // opções de paciente para a busca
    const opcoesPac = [
        ...pacientes.map((p) => ({ rotulo: `${nomeDoRegistro(p, "individual")} — ${p.id}`, origem: "individual", id: p.id })),
        ...casais.map((c) => ({ rotulo: `${nomeDoRegistro(c, "casal")} (Casal) — ${c.id}`, origem: "casal", id: c.id }))
    ];

    const cabecalhoFixo = regFixo
        ? `<div class="ag-paciente-fixo"><i class="ti ti-user"></i> ${escAg(nomeDoRegistro(regFixo, fixo.origem))}${fixo.origem === "casal" ? " (Casal)" : ""}</div>`
        : avulsoFixo
            ? `<div class="ag-paciente-fixo"><i class="ti ti-user-question"></i> ${escAg(avulsoFixo.nome)} <span class="ag-tag-avulso">sem cadastro</span></div>`
            : `
            <label class="ag-rotulo">Paciente</label>
            <div class="ag-seg">
                <button type="button" data-modo="cadastrado" class="on">Paciente cadastrado</button>
                <button type="button" data-modo="manual">Paciente (Sem Cadastro)</button>
            </div>
            <div id="agBlocoCadastrado">
                <input id="agBusca" class="ag-input" list="agListaPac" placeholder="Digite parte do nome e escolha na lista" autocomplete="off">
                <datalist id="agListaPac">${opcoesPac.map((o) => `<option value="${escAg(o.rotulo)}">`).join("")}</datalist>
            </div>
            <div id="agBlocoManual" style="display:none">
                <div class="ag-linha">
                    <div><input id="agNomeManual" class="ag-input" placeholder="Nome"></div>
                    <div style="max-width:42%"><input id="agTelManual" class="ag-input" placeholder="Telefone (opcional)"></div>
                </div>
            </div>`;

    const html = `
        <div class="ag-janela">
            ${cabecalhoFixo}
            <div class="ag-linha">
                <div><label class="ag-rotulo">Data</label><input type="date" id="agData" class="ag-input" value="${escAg(dataIni)}"></div>
                <div><label class="ag-rotulo">Hora</label><input type="time" id="agHora" class="ag-input" value="${escAg(horaIni)}"></div>
                <div><label class="ag-rotulo">Duração</label>
                    <select id="agDuracao" class="ag-input">${DURACOES.map((d) => `<option value="${d}" ${d === duracaoIni ? "selected" : ""}>${d} min</option>`).join("")}</select>
                </div>
            </div>
            <div id="agAtendidoBloco" style="display:none">
                <label class="ag-rotulo">Quem vai ser atendido nesta sessão</label>
                <div class="ag-seg ag-seg-atendido" id="agAtendido"></div>
            </div>
            <div id="agInfo" class="ag-info" style="display:none"></div>
            <div id="agRepetirBloco" class="ag-repetir" style="display:none">
                <label class="ag-check"><input type="checkbox" id="agRepetir">
                    <span>Agendar também as próximas sessões sem data,
                    <select id="agFrequencia"><option value="7">toda semana</option><option value="14">a cada 15 dias</option></select>
                    neste horário</span></label>
                <div id="agPrevia" class="ag-previa"></div>
            </div>
            <div id="agConflito" class="ag-conflito" style="display:none"></div>
        </div>`;

    let modo = "cadastrado";
    let atendidoEscolhido = null;   // casal: "p1" | "p2" | "ambos"
    let atendidoDoCasal = null;     // de qual casal/sessão os botões foram montados
    let estado = { reg: regFixo, origem: fixo ? fixo.origem : null, alvo: fixo && fixo.origem !== "avulso" ? fixo : null, livres: [] };

    function lerSelecaoBusca(popup) {
        const campo = popup.querySelector("#agBusca");
        if (!campo) return null;
        const op = opcoesPac.find((o) => o.rotulo === campo.value.trim());
        if (!op) return null;
        const reg = (op.origem === "casal" ? casais : pacientes).find((r) => String(r.id) === String(op.id));
        return reg ? { reg, origem: op.origem } : null;
    }

    function atualizar(popup) {
        const data = popup.querySelector("#agData").value;
        const hora = popup.querySelector("#agHora").value;
        const duracao = Number(popup.querySelector("#agDuracao").value);
        const info = popup.querySelector("#agInfo");
        const repBloco = popup.querySelector("#agRepetirBloco");
        const conflitoEl = popup.querySelector("#agConflito");

        // quem é o paciente
        if (!fixo) {
            if (modo === "cadastrado") {
                const sel = lerSelecaoBusca(popup);
                estado.reg = sel ? sel.reg : null;
                estado.origem = sel ? sel.origem : null;
                estado.alvo = sel ? escolherAlvo(sel.reg, sel.origem) : null;
            } else {
                estado.reg = null; estado.origem = "avulso"; estado.alvo = null;
            }
        }

        // casal + sessão normal: escolher quem vai (a 1ª Consulta é sempre conjunta)
        const blocoAtendido = popup.querySelector("#agAtendidoBloco");
        const precisaAtendido = estado.origem === "casal" && estado.reg && estado.alvo && estado.alvo.tipo === "sessao";
        if (precisaAtendido) {
            const chaveCasal = `${estado.reg.id}|${estado.alvo.index}`;
            if (atendidoDoCasal !== chaveCasal) {
                atendidoDoCasal = chaveCasal;
                const sessaoAtual = (estado.reg.sessoes || [])[estado.alvo.index];
                atendidoEscolhido = sessaoAtual && ["p1", "p2", "ambos"].includes(sessaoAtual.atendido) ? sessaoAtual.atendido : null;
                const opcoes = [
                    ["p1", estado.reg.p1NomeCompleto || "Pessoa 1"],
                    ["p2", estado.reg.p2NomeCompleto || "Pessoa 2"],
                    ["ambos", "Os dois (casal)"]
                ];
                popup.querySelector("#agAtendido").innerHTML = opcoes.map(([v, nome]) =>
                    `<button type="button" data-atendido="${v}" class="${atendidoEscolhido === v ? "on" : ""}">${escAg(nome)}</button>`).join("");
                popup.querySelectorAll("#agAtendido button").forEach((b) => b.addEventListener("click", () => {
                    atendidoEscolhido = b.dataset.atendido;
                    popup.querySelectorAll("#agAtendido button").forEach((x) => x.classList.toggle("on", x === b));
                    atualizar(popup);
                }));
            }
            blocoAtendido.style.display = "";
        } else {
            atendidoDoCasal = null;
            atendidoEscolhido = null;
            blocoAtendido.style.display = "none";
        }

        // para onde vai
        if (estado.reg && estado.alvo) {
            info.style.display = "";
            info.innerHTML = `<i class="ti ti-info-circle"></i> Este horário vai para ${descreverAlvo(estado.reg, estado.alvo)}.`;
            estado.livres = editandoRealizada ? [] : proximasLivres(estado.reg, estado.alvo);
            repBloco.style.display = estado.livres.length && !estado.alvo.nova ? "" : "none";
            if (editandoRealizada) info.innerHTML = `<i class="ti ti-info-circle"></i> Corrigindo a data ${descreverAlvo(estado.reg, estado.alvo).replace(/^a /, "da ").replace(/^uma /, "de uma ")}, que já foi <b>realizada</b>. A situação continua Realizada.`;
        } else if (!fixo && modo === "manual") {
            info.style.display = "";
            info.innerHTML = `<i class="ti ti-info-circle"></i> Fica na agenda como <b>sem cadastro</b>. Depois é só clicar nele e em <b>Cadastrar paciente</b>.`;
            repBloco.style.display = "none";
            estado.livres = [];
        } else {
            info.style.display = "none";
            repBloco.style.display = "none";
            estado.livres = [];
        }

        // datas das próximas (repetição)
        const repetir = repBloco.style.display !== "none" && popup.querySelector("#agRepetir").checked;
        const passo = Number(popup.querySelector("#agFrequencia").value);
        const previa = popup.querySelector("#agPrevia");
        estado.extras = [];
        if (repetir && ehDataISO(data) && hora) {
            estado.extras = estado.livres.map((idx, n) => ({ tipo: "sessao", index: idx, data: somarDias(data, passo * (n + 1)), hora, duracao, atendido: atendidoEscolhido }));
            previa.innerHTML = estado.extras.map((x) =>
                `Sessão #${String(x.index + 1).padStart(3, "0")} → ${diaDaSemana(x.data)}, ${dataISOparaBR(x.data)} às ${x.hora}`).join("<br>");
        } else {
            previa.innerHTML = "";
        }

        // conflitos (o próprio atendimento que está sendo remarcado não conta)
        const ignorar = [];
        if (estado.alvo) ignorar.push(estado.alvo);
        if (avulsoFixo) ignorar.push({ origem: "avulso", id: avulsoFixo.id, tipo: "avulso" });
        const avisos = [];
        [{ data, hora }, ...estado.extras].forEach((h) => {
            conflitosNoHorario(todos, h.data, h.hora, duracao, ignorar).forEach((c) => {
                avisos.push(`${dataISOparaBR(h.data)} às ${h.hora} já tem <b>${escAg(c.nome)}</b> (${c.hora}, ${c.duracao} min)`);
            });
        });
        estado.avisos = avisos;
        conflitoEl.style.display = avisos.length ? "" : "none";
        conflitoEl.innerHTML = avisos.length ? `<i class="ti ti-alert-triangle"></i> ${avisos.join("<br>")}` : "";
    }

    const resultado = await Swal.fire({
        title: editandoRealizada ? "Editar data" : remarcando ? "Remarcar" : "Agendar",
        html,
        width: 560,
        showCancelButton: true,
        confirmButtonText: editandoRealizada ? "Salvar" : remarcando ? "Remarcar" : "Agendar",
        cancelButtonText: "Cancelar",
        focusConfirm: false,
        confirmButtonColor: "#8a9e78",
        customClass: { popup: "ag-popup" },
        didOpen: (popup) => {
            popup.querySelectorAll(".ag-seg button").forEach((b) => b.addEventListener("click", () => {
                modo = b.dataset.modo;
                popup.querySelectorAll(".ag-seg button").forEach((x) => x.classList.toggle("on", x === b));
                popup.querySelector("#agBlocoCadastrado").style.display = modo === "cadastrado" ? "" : "none";
                popup.querySelector("#agBlocoManual").style.display = modo === "manual" ? "" : "none";
                atualizar(popup);
            }));
            ["input", "change"].forEach((ev) => popup.addEventListener(ev, () => atualizar(popup)));
            atualizar(popup);
            const foco = popup.querySelector("#agBusca") || popup.querySelector("#agHora");
            if (foco) foco.focus();
        },
        preConfirm: () => {
            const popup = Swal.getPopup();
            atualizar(popup);
            const data = popup.querySelector("#agData").value;
            const hora = popup.querySelector("#agHora").value;
            const duracao = Number(popup.querySelector("#agDuracao").value);
            if (!ehDataISO(data) || !hora) {
                Swal.showValidationMessage("Escolha a data e a hora.");
                return false;
            }
            if (!fixo && modo === "cadastrado" && !estado.reg) {
                Swal.showValidationMessage("Escolha o paciente na lista (digite parte do nome).");
                return false;
            }
            if (estado.origem === "casal" && estado.alvo && estado.alvo.tipo === "sessao" && !atendidoEscolhido) {
                Swal.showValidationMessage("Escolha quem vai ser atendido nesta sessão.");
                return false;
            }
            const nomeManual = popup.querySelector("#agNomeManual");
            if (!fixo && modo === "manual" && !(nomeManual && nomeManual.value.trim())) {
                Swal.showValidationMessage("Escreva o nome de quem vai ser atendido.");
                return false;
            }
            return {
                data, hora, duracao,
                avisos: estado.avisos || [],
                manual: !fixo && modo === "manual"
                    ? { nome: nomeManual.value.trim(), telefone: (popup.querySelector("#agTelManual").value || "").trim() }
                    : null,
                reg: estado.reg, origem: estado.origem, alvo: estado.alvo, extras: estado.extras || [],
                atendido: atendidoEscolhido
            };
        }
    });

    if (!resultado.isConfirmed) return false;
    const r = resultado.value;

    if (r.avisos.length) {
        const conf = await Swal.fire({
            icon: "warning",
            title: "Horário ocupado",
            html: `${r.avisos.join("<br>")}<br><br>Agendar assim mesmo?`,
            showCancelButton: true,
            confirmButtonText: "Agendar assim mesmo",
            confirmButtonColor: "#d08a3a",
            cancelButtonText: "Voltar"
        });
        if (!conf.isConfirmed) return abrirJanelaAgendar(opcoes);
    }

    try {
        if (avulsoFixo) {
            await alterarAtendimento({ origem: "avulso", id: avulsoFixo.id }, (a) => {
                a.data = r.data; a.hora = r.hora; a.duracao = r.duracao;
                if (a.status === "cancelada" || a.status === "falta") a.status = "agendada";
            });
        } else if (r.manual) {
            const lista = await lerListaAg(CHAVE_AVULSOS);
            lista.push({ id: gerarIdAvulso(), nome: r.manual.nome, telefone: r.manual.telefone, data: r.data, hora: r.hora,
                duracao: r.duracao, status: "agendada", criadoEm: new Date().toISOString() });
            await window.storage.setItem(CHAVE_AVULSOS, JSON.stringify(lista));
        } else {
            await gravarHorarios(r.origem, r.reg.id, [{ ...r.alvo, data: r.data, hora: r.hora, duracao: r.duracao, atendido: r.atendido }, ...r.extras]);
        }
    } catch (e) {
        mostrarMensagem("Não foi possível agendar. Tente de novo.", "error");
        return false;
    }

    const qtd = 1 + r.extras.length;
    mostrarMensagem(editandoRealizada ? "Data corrigida!" : qtd > 1 ? `${qtd} horários agendados!` : (remarcando ? "Horário remarcado!" : "Horário agendado!"), "success");
    avisarMudancaAgenda();
    return true;
}

// =========================
// JANELA DO ATENDIMENTO (clicar num horário marcado)
// =========================
async function abrirJanelaAtendimento(item) {
    const quando = `${diaDaSemana(item.data)}, ${dataISOparaBR(item.data)}${item.hora ? ` às ${item.hora}` : ""} · ${item.duracao} min`;
    const ehAvulso = item.origem === "avulso";
    const situacoes = ["agendada", "realizada", "falta", "cancelada"];

    const html = `
        <div class="ag-janela">
            <p class="ag-sub">${ehAvulso ? '<span class="ag-tag-avulso">sem cadastro</span> · ' : `${escAg(item.numero)} · `}${quando}</p>
            ${ehAvulso && item.telefone ? `<div class="ag-dado"><i class="ti ti-phone"></i> ${escAg(item.telefone)}</div>` : ""}
            <label class="ag-rotulo">Situação</label>
            <div class="ag-situacoes">
                ${situacoes.map((s) => `<button type="button" data-situacao="${s}" class="${item.status === s ? "on" : ""}">${NOMES_SITUACAO[s]}</button>`).join("")}
            </div>
            <div class="ag-acoes">
                <button type="button" data-acao="remarcar"><i class="ti ti-calendar-repeat"></i> Remarcar</button>
                ${ehAvulso
                    ? `<button type="button" data-acao="cadastrar"><i class="ti ti-user-plus"></i> Cadastrar paciente</button>
                       <button type="button" data-acao="excluir-avulso" class="perigo"><i class="ti ti-calendar-x"></i> Tirar da agenda</button>`
                    : `<button type="button" data-acao="prontuario"><i class="ti ti-notes"></i> Abrir prontuário</button>
                       <button type="button" data-acao="ficha"><i class="ti ti-id"></i> Ver ficha</button>
                       <button type="button" data-acao="tirar" class="perigo"><i class="ti ti-calendar-x"></i> Tirar da agenda</button>`}
            </div>
            <p class="ag-nota">${ehAvulso
                ? "Cadastrar paciente: o nome e o telefone já vêm preenchidos e este horário vira a 1ª Consulta."
                : "Tirar da agenda: apaga só a data e a hora — a sessão continua no pacote, esperando nova data."}</p>
        </div>`;

    let acao = null;
    await Swal.fire({
        title: escAg(item.nome),
        html,
        width: 540,
        showConfirmButton: false,
        showCloseButton: true,
        customClass: { popup: "ag-popup" },
        didOpen: (popup) => {
            popup.querySelectorAll("[data-situacao]").forEach((b) => b.addEventListener("click", async () => {
                const nova = b.dataset.situacao;
                await alterarAtendimento(item, (s) => { s.status = nova; });
                item.status = nova;
                popup.querySelectorAll("[data-situacao]").forEach((x) => x.classList.toggle("on", x === b));
                avisarMudancaAgenda();
            }));
            popup.querySelectorAll("[data-acao]").forEach((b) => b.addEventListener("click", () => {
                acao = b.dataset.acao;
                Swal.close();
            }));
        }
    });

    if (acao === "remarcar") {
        await abrirJanelaAgendar({ alvo: ehAvulso ? { origem: "avulso", id: item.id } : { origem: item.origem, id: item.id, tipo: item.tipo, index: item.index } });
    } else if (acao === "ficha") {
        window.location.href = `ficha.html?id=${encodeURIComponent(item.id)}`;
    } else if (acao === "prontuario") {
        await abrirProntuarioDoAtendimento(item);
    } else if (acao === "cadastrar") {
        const p = new URLSearchParams({ avulso: item.id, nome: item.nome || "", telefone: item.telefone || "" });
        window.location.href = `novopaciente.html?${p.toString()}`;
    } else if (acao === "tirar" || acao === "excluir-avulso") {
        const resp = await mostrarConfirmacao(acao === "tirar"
            ? "Tirar este horário da agenda? A sessão continua no pacote, só fica sem data."
            : "Tirar este agendamento (sem cadastro) da agenda?");
        if (!resp.isConfirmed) return;
        if (acao === "tirar") {
            await alterarAtendimento(item, (s) => { s.data = ""; s.hora = ""; s.status = "agendada"; });
        } else {
            const lista = await lerListaAg(CHAVE_AVULSOS);
            const i = lista.findIndex((a) => String(a.id) === String(item.id));
            if (i >= 0) { lista.splice(i, 1); await window.storage.setItem(CHAVE_AVULSOS, JSON.stringify(lista)); }
        }
        mostrarMensagem("Horário tirado da agenda.", "success");
        avisarMudancaAgenda();
    }
}

async function abrirProntuarioDoAtendimento(item) {
    const volta = "&voltar=sessoes";
    if (item.origem === "individual") {
        window.location.href = `evolucao.html?id=${item.id}${item.tipo === "consulta" ? "&tipo=consulta" : `&sessao=${item.index}`}${volta}`;
        return;
    }
    if (item.tipo === "consulta") {
        window.location.href = `evolucao.html?id=${item.id}&origem=casal&tipo=consulta${volta}`;
        return;
    }
    const casais = await lerListaAg("casais");
    const casal = casais.find((c) => String(c.id) === String(item.id));
    const s = casal && (casal.sessoes || [])[item.index];
    const atendido = s && s.atendido;
    if (!atendido) {
        mostrarMensagem("Clique em Remarcar e escolha quem vai ser atendido nesta sessão antes de abrir o prontuário.", "warning");
        return;
    }
    const nomePessoa = atendido === "p1" ? (casal.p1NomeCompleto || "Pessoa 1") : (casal.p2NomeCompleto || "Pessoa 2");
    window.location.href = `evolucao.html?id=${item.id}&origem=casal&pessoa=${atendido}&nome=${encodeURIComponent(nomePessoa)}&sessao=${item.index}${volta}`;
}
