// ═══════════════════════════════════════════════
// SESSÕES — visão "Agenda (por dia)"
// Calendário + horários do dia. Clicar num horário livre abre a janela
// "Agendar"; clicar num atendimento abre o que dá para fazer com ele.
// (a antiga página Agenda agora vive aqui)
// ═══════════════════════════════════════════════

const MESES_AG = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const CHAVE_VISAO = "sessoesVisao";

let mesExibido = new Date();
mesExibido.setDate(1);
let diaAgenda = hojeISOAg();
let visaoAtual = "paciente";

// ---------- trocar de visão ----------
function mostrarVisao(visao) {
    visaoAtual = visao === "agenda" ? "agenda" : "paciente";
    document.getElementById("visaoAgenda").style.display = visaoAtual === "agenda" ? "" : "none";
    document.getElementById("visaoPaciente").style.display = visaoAtual === "paciente" ? "" : "none";
    document.querySelectorAll(".visao-btn").forEach((b) => b.classList.toggle("on", b.dataset.visao === visaoAtual));
    try { localStorage.setItem(CHAVE_VISAO, visaoAtual); } catch (e) { }
    if (visaoAtual === "agenda") renderAgenda();
}

document.querySelectorAll(".visao-btn").forEach((b) => b.addEventListener("click", () => mostrarVisao(b.dataset.visao)));

// ---------- calendário ----------
async function renderCalendarioAg(todos) {
    const ano = mesExibido.getFullYear();
    const mes = mesExibido.getMonth();
    document.getElementById("agMesAno").textContent = `${MESES_AG[mes]} ${ano}`;

    const comAtendimento = new Set(todos.filter((a) => a.status !== "cancelada").map((a) => a.data));
    const hoje = hojeISOAg();
    const inicio = new Date(ano, mes, 1).getDay();
    const total = new Date(ano, mes + 1, 0).getDate();

    let html = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d) => `<div class="ag-ds">${d}</div>`).join("");
    for (let i = 0; i < inicio; i++) html += "<div></div>";
    for (let d = 1; d <= total; d++) {
        const iso = `${ano}-${String(mes + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        const cls = ["ag-d", comAtendimento.has(iso) ? "tem" : "", iso === diaAgenda ? "sel" : "", iso === hoje ? "hoje" : ""].join(" ");
        html += `<button type="button" class="${cls}" data-dia="${iso}">${d}</button>`;
    }
    document.getElementById("agCalendario").innerHTML = html;
}

// ---------- dia ----------
function rotuloDia(iso) {
    const [a, m, d] = iso.split("-").map(Number);
    const txt = new Date(a, m - 1, d).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function hhmm(min) {
    return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function renderDiaAg(todos) {
    const doDia = todos.filter((a) => a.data === diaAgenda).sort((a, b) => (minutos(a.hora) ?? -1) - (minutos(b.hora) ?? -1));
    document.getElementById("agTituloDia").textContent = rotuloDia(diaAgenda);

    const ativos = doDia.filter((a) => a.status !== "cancelada");
    const realizados = doDia.filter((a) => a.status === "realizada").length;
    const faltas = doDia.filter((a) => a.status === "falta").length;
    document.getElementById("agResumo").innerHTML =
        `<span><b>${ativos.length}</b> atendimento${ativos.length === 1 ? "" : "s"}</span>` +
        (realizados ? `<span>✔ ${realizados} realizado${realizados === 1 ? "" : "s"}</span>` : "") +
        (faltas ? `<span>✖ ${faltas} falta${faltas === 1 ? "" : "s"}</span>` : "");

    // horários: de 30 em 30 min (07:00–20:00) + os marcados fora da grade;
    // o tempo ocupado por um atendimento não aparece como "Livre"
    const linhas = [];
    const semHora = doDia.filter((a) => !a.hora);
    semHora.forEach((a) => linhas.push({ tipo: "atendimento", min: -1, a }));

    const ocupados = doDia.filter((a) => a.hora && a.status !== "cancelada" && a.status !== "falta")
        .map((a) => ({ ini: minutos(a.hora), fim: minutos(a.hora) + a.duracao }));
    const dentroDeAtendimento = (min) => ocupados.some((o) => min > o.ini && min < o.fim);

    const comHora = doDia.filter((a) => a.hora);
    const inicios = new Set(comHora.map((a) => minutos(a.hora)));
    for (let min = 7 * 60; min <= 20 * 60; min += 30) {
        if (inicios.has(min) || dentroDeAtendimento(min)) continue;
        linhas.push({ tipo: "livre", min });
    }
    comHora.forEach((a) => linhas.push({ tipo: "atendimento", min: minutos(a.hora), a }));
    linhas.sort((x, y) => x.min - y.min || (x.tipo === "atendimento" ? -1 : 1));

    const passado = diaAgenda < hojeISOAg();
    let html = "";
    let ultimoMin = null;
    linhas.forEach((l) => {
        if (l.tipo === "livre") {
            html += `<div class="ag-h livre ${passado ? "passado" : ""}" data-hora="${hhmm(l.min)}">
                <span class="t">${hhmm(l.min)}</span><span>Livre</span>
                <span class="add"><i class="ti ti-plus"></i> Agendar neste horário</span></div>`;
            return;
        }
        const a = l.a;
        const mesmoHorario = ultimoMin === l.min && l.min >= 0;
        ultimoMin = l.min;
        const st = a.origem === "avulso" && a.status === "agendada" ? "manual" : a.status;
        const info = a.origem === "avulso"
            ? `${a.telefone ? escAg(a.telefone) + " · " : ""}${a.duracao} min`
            : `${a.tipo === "consulta" ? "" : escAg(a.numero) + " · "}${a.duracao} min`;
        const badge = a.tipo === "consulta" ? '<span class="ag-badge">1ª Consulta</span>'
            : a.origem === "avulso" ? '<span class="ag-badge avulso">sem cadastro</span>' : "";
        const fim = a.hora ? hhmm(minutos(a.hora) + a.duracao) : "";
        html += `<div class="ag-h">
            <span class="t">${mesmoHorario ? "" : (a.hora || "—")}</span>
            <button type="button" class="ag-at st-${st}" data-chave="${escAg(JSON.stringify({ origem: a.origem, id: a.id, tipo: a.tipo, index: a.index }))}">
                <span class="nome">${escAg(a.nome)}</span>${badge}
                <small>${info}${fim && a.duracao > 30 ? ` · até ${fim}` : ""}</small>
                <span class="sit">${NOMES_SITUACAO[a.status] || ""}</span>
            </button></div>`;
    });
    if (!linhas.length) html = '<p class="ag-vazio">Nenhum horário.</p>';
    document.getElementById("agDia").innerHTML = html;
}

let ultimosAtendimentos = [];
async function renderAgenda() {
    if (visaoAtual !== "agenda") return;
    ultimosAtendimentos = await listarAtendimentos();
    await renderCalendarioAg(ultimosAtendimentos);
    renderDiaAg(ultimosAtendimentos);
}

// ---------- cliques ----------
document.getElementById("agCalendario").addEventListener("click", (e) => {
    const b = e.target.closest("[data-dia]");
    if (!b) return;
    diaAgenda = b.dataset.dia;
    renderAgenda();
});

document.getElementById("agAnterior").addEventListener("click", () => { mesExibido.setMonth(mesExibido.getMonth() - 1); renderAgenda(); });
document.getElementById("agProximo").addEventListener("click", () => { mesExibido.setMonth(mesExibido.getMonth() + 1); renderAgenda(); });
document.getElementById("agHoje").addEventListener("click", () => {
    diaAgenda = hojeISOAg();
    mesExibido = new Date();
    mesExibido.setDate(1);
    renderAgenda();
});

document.getElementById("agDia").addEventListener("click", (e) => {
    const livre = e.target.closest(".ag-h.livre");
    if (livre) {
        abrirJanelaAgendar({ data: diaAgenda, hora: livre.dataset.hora });
        return;
    }
    const bt = e.target.closest(".ag-at");
    if (!bt) return;
    const chave = JSON.parse(bt.dataset.chave);
    const item = ultimosAtendimentos.find((a) => mesmoAtendimento(a, chave));
    if (item) abrirJanelaAtendimento(item);
});

document.getElementById("agNovo").addEventListener("click", () => abrirJanelaAgendar({ data: diaAgenda }));

// qualquer mudança (agendar, remarcar, situação) redesenha as duas visões
document.addEventListener("agenda-mudou", () => {
    renderAgenda();
    if (typeof renderSessoes === "function") renderSessoes();
});

// visão inicial: sempre "Por paciente" ao entrar em Sessões;
// a Agenda abre direto só pelo link "Ver agenda completa" (?visao=agenda)
(function iniciarVisao() {
    const pedida = new URLSearchParams(window.location.search).get("visao");
    mostrarVisao(pedida === "agenda" ? "agenda" : "paciente");
})();
