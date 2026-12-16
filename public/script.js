// ===============================
// Junta TUDO que aparece na página Sessões em uma lista só:
// a "1ª Consulta" + as sessões normais, de pacientes individuais e casais.
// Quem está na Lixeira fica de fora.
// (no caso do casal, o nome exibido é de quem foi atendido naquela sessão)
// ===============================
function obterSessoesUnificadas(pacientes, casais) {
    const sessoesUnificadas = [];

    function adicionar(sessao, nomeExibicao, isCasal, teveAlta) {
        if (!sessao) return;
        // de quem já recebeu alta, só conta o que realmente aconteceu
        // (sessões que ficaram "agendadas" não aparecem mais como próximas)
        if (teveAlta && sessao.status !== "realizada" && sessao.status !== "cancelada") return;
        sessoesUnificadas.push({
            nomeExibicao,
            data: sessao.data,
            hora: sessao.hora,
            status: sessao.status,
            duracao: sessao.duracao,
            isCasal,
        });
    }

    pacientes.forEach(paciente => {
        if (paciente.excluido) return;

        adicionar(paciente.consulta, paciente.nomeCompleto, false, paciente.alta);

        (paciente.sessoes || []).forEach(sessao => {
            adicionar(sessao, paciente.nomeCompleto, false, paciente.alta);
        });
    });

    casais.forEach(casal => {
        if (casal.excluido) return;

        const nomeCasal = `${casal.p1NomeCompleto || "?"} e ${casal.p2NomeCompleto || "?"}`;

        adicionar(casal.consulta, `${nomeCasal} (Casal)`, true, casal.alta);

        (casal.sessoes || []).forEach(sessao => {
            let nomeAtendido;

            if (sessao.atendido === "p1") {
                nomeAtendido = casal.p1NomeCompleto || "Pessoa 1";
            } else if (sessao.atendido === "p2") {
                nomeAtendido = casal.p2NomeCompleto || "Pessoa 2";
            } else {
                // ainda não escolheram quem vai nessa sessão
                nomeAtendido = nomeCasal;
            }

            adicionar(sessao, `${nomeAtendido} (Casal)`, true, casal.alta);
        });
    });

    return sessoesUnificadas;
}

async function atualizarStatusAutomatico() {
    let pacientes = JSON.parse(await window.storage.getItem("pacientes")) || [];
    let casais = JSON.parse(await window.storage.getItem("casais")) || [];
    const agora = new Date();
    let alterouPacientes = false;
    let alterouCasais = false;

    function calcularNovoStatus(sessao) {
        if (!sessao.data || !sessao.hora) return null;
        if (sessao.status === "cancelada" || sessao.status === "falta") return null; // respeita a situação marcada à mão

        const duracao = Number(sessao.duracao) || 60; // mesmo padrão da página Sessões
        const inicio = new Date(`${sessao.data}T${sessao.hora}`);
        const fim = new Date(inicio);
        fim.setMinutes(fim.getMinutes() + duracao);

        if (agora < inicio) return "agendada";
        if (agora >= inicio && agora < fim) return "andamento";
        return "realizada";
    }

    pacientes.forEach(paciente => {
        [paciente.consulta, ...(paciente.sessoes || [])].forEach(sessao => {
            if (!sessao) return;
            const novoStatus = calcularNovoStatus(sessao);
            if (novoStatus && sessao.status !== novoStatus) {
                sessao.status = novoStatus;
                alterouPacientes = true;
            }
        });
    });

    casais.forEach(casal => {
        [casal.consulta, ...(casal.sessoes || [])].forEach(sessao => {
            if (!sessao) return;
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

    return alterouPacientes || alterouCasais;
}

document.addEventListener("DOMContentLoaded", () => {

    // SAUDAÇÃO — roda só uma vez
    const horaAtual = new Date().getHours();
    const elementoSaudacao = document.getElementById("saudacao");
    if (horaAtual >= 5 && horaAtual < 12) {
        elementoSaudacao.textContent = "Bom dia";
    } else if (horaAtual >= 12 && horaAtual < 18) {
        elementoSaudacao.textContent = "Boa tarde";
    } else {
        elementoSaudacao.textContent = "Boa noite";
    }

    // FUNÇÃO PRINCIPAL
    async function atualizarHome() {

        await atualizarStatusAutomatico(); // atualiza status antes de ler

        const pacientes = JSON.parse(await window.storage.getItem("pacientes")) || [];
        const casais = JSON.parse(await window.storage.getItem("casais")) || [];
        const agora = new Date();
        const hojeFormatado = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;

        // TOTAL DE PACIENTES
        document.getElementById("totalPacientes").textContent =
            pacientes.filter(p => !p.excluido && !p.alta).length;

        // TOTAL DE CASAIS
        document.getElementById("totalCasais").textContent =
            casais.filter(c => !c.excluido && !c.alta).length;

        // junta tudo (pacientes + casais) numa lista só de sessões
        const todasSessoes = obterSessoesUnificadas(pacientes, casais);

        // agendamentos de quem ainda não tem cadastro (Sessões → Agenda → "Paciente (Sem Cadastro)")
        // entram em "Sessões hoje", "Próxima sessão" e no Resumo da Agenda
        let avulsos = [];
        try { avulsos = JSON.parse(await window.storage.getItem("agendaAvulsa")) || []; } catch (e) { avulsos = []; }
        avulsos.forEach(a => {
            if (!a || !a.data) return;
            todasSessoes.push({ nomeExibicao: `${a.nome || "-"} (sem cadastro)`, nomeCurto: a.nome || "-", data: a.data, hora: a.hora, status: a.status || "agendada", duracao: a.duracao, semCadastro: true });
        });

        // SESSÕES HOJE
        let totalHoje = 0;
        todasSessoes.forEach(s => {
            if (s.data === hojeFormatado && s.status !== "cancelada") totalHoje++;
        });
        document.getElementById("sessoesHoje").textContent = totalHoje;

        // PRÓXIMA SESSÃO
        let proximaSessao = null;
        todasSessoes.forEach(sessao => {
            if (!sessao.data || !sessao.hora) return;
            if ((sessao.status || "").trim().toLowerCase() !== "agendada") return;
            if (!sessao.hora.includes(":")) return;
            const dataSessao = new Date(`${sessao.data}T${sessao.hora.trim()}`);
            if (isNaN(dataSessao) || dataSessao < agora) return;
            if (!proximaSessao || dataSessao < proximaSessao.dataHora) {
                proximaSessao = { nomeExibicao: sessao.nomeExibicao, dataHora: dataSessao };
            }
        });

        const el = document.getElementById("proximaSessao");
        if (proximaSessao) {
            const dataBR = proximaSessao.dataHora.toLocaleDateString("pt-BR");
            const horaBR = proximaSessao.dataHora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
            const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
            const diaSessao = new Date(proximaSessao.dataHora); diaSessao.setHours(0, 0, 0, 0);
            const diffDias = Math.round((diaSessao - hoje) / (1000 * 60 * 60 * 24));
            const statusVisual = diffDias === 0 ? "🟢 Hoje" : diffDias === 1 ? "🟡 Amanhã" : diffDias <= 3 ? "🟡 Próximos dias" : "🔵 Agendada";
            el.innerHTML = `<strong>${proximaSessao.nomeExibicao}</strong><br>${dataBR} às ${horaBR}<br><small>${statusVisual}</small>`;
        } else {
            el.textContent = "Nenhuma";
        }

        // RESUMO DA AGENDA: hoje e amanhã
        const isoDoDia = (n) => {
            const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + n);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        };
        const tituloDoDia = (n) => {
            const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + n);
            const dataCurta = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
            if (n === 0) return `Hoje <span>${dataCurta}</span>`;
            if (n === 1) return `Amanhã <span>${dataCurta}</span>`;
            const semana = d.toLocaleDateString("pt-BR", { weekday: "long" });
            return `${semana.charAt(0).toUpperCase() + semana.slice(1)} <span>${dataCurta}</span>`;
        };
        const mapaStatus = {
            agendada: ["sessao-agendada", "badge-agendada", "Agendada"],
            realizada: ["sessao-realizada", "badge-realizada", "Realizada"],
            cancelada: ["sessao-cancelada", "badge-cancelada", "Cancelada"],
            andamento: ["sessao-andamento", "badge-andamento", "Em Andamento"],
            falta: ["sessao-falta", "badge-falta", "Falta"],
        };
        const escHome = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

        const agendaHojeEl = document.getElementById("agendaHoje");
        agendaHojeEl.innerHTML = [0, 1].map(n => {
            const dia = isoDoDia(n);
            const itens = todasSessoes
                .filter(s => s.data === dia)
                .sort((a, b) => (a.hora || "").localeCompare(b.hora || ""));
            const lista = itens.length
                ? itens.map(item => {
                    const status = (item.status || "").toLowerCase().trim();
                    const [classe, badge, textoBadge] = mapaStatus[status] || ["", "", status];
                    return `
                    <div class="item-agenda ${classe}">
                        <strong>${escHome(item.hora || "--:--")}</strong>
                        <div class="item-agenda-info">
                            <div class="item-agenda-name">${escHome(item.semCadastro ? item.nomeCurto : item.nomeExibicao)}${item.semCadastro ? ' <span class="item-agenda-sem-cadastro">sem cadastro</span>' : ""}</div>
                        </div>
                        <span class="item-agenda-badge ${badge}">${escHome(textoBadge)}</span>
                    </div>`;
                }).join("")
                : `<p class="agenda-dia-vazio">Nenhum atendimento.</p>`;
            return `<div class="agenda-dia"><div class="agenda-dia-titulo">${tituloDoDia(n)}</div>${lista}</div>`;
        }).join("");

        // RESUMO GERAL — mesma conta dos contadores da tela de Sessões:
        // 1ª Consulta + sessões de todos os pacientes e casais em atendimento
        // (fora quem está na Lixeira e quem já recebeu alta).
        // "Agendadas" junta agendadas + em andamento, igual à tela de Sessões.
        let totalGeral = 0, realizadas = 0, agendadas = 0, canceladas = 0;

        [...pacientes, ...casais]
            .filter(r => !r.excluido && !r.alta)
            .forEach(registro => {
                [registro.consulta, ...(registro.sessoes || [])]
                    .filter(Boolean)
                    .forEach(sessao => {
                        const status = (sessao.status || "").trim().toLowerCase();
                        totalGeral++;
                        if (status === "realizada") realizadas++;
                        else if (status === "agendada" || status === "andamento") agendadas++;
                        else if (status === "cancelada") canceladas++;
                    });
            });

        const totalAltas = [...pacientes, ...casais].filter(r => r.alta && !r.excluido).length;

        document.getElementById("resumoTotal").textContent = totalGeral;
        document.getElementById("resumoRealizadas").textContent = realizadas;
        document.getElementById("resumoAgendadas").textContent = agendadas;
        document.getElementById("resumoCanceladas").textContent = canceladas;
        document.getElementById("resumoAltas").textContent = totalAltas;
    }


    // RODA NA ABERTURA E A CADA 1 SEGUNDO
    async function iniciarHome() {
        await atualizarHome();
    }

    iniciarHome();

    setInterval(async () => {
        const alterou = await atualizarStatusAutomatico();
        if (alterou) await atualizarHome();
    }, 1000);

    // CARDS CLICÁVEIS
    document.querySelectorAll(".home-card").forEach(card => {
        card.addEventListener("click", () => {
            const link = card.dataset.link;
            if (link) window.location.href = link;
        });
    });

});