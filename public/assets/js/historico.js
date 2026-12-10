// ═══════════════════════════════════════════════
// HISTÓRICO DO PACIENTE (aberto pelo link "Histórico" da Ficha)
// Mostra o que foi feito com o paciente, quando e em qual computador.
// Duas fontes (só leitura, nada é gravado por esta tela):
//  1) carimbos da sincronização: quando cada parte do cadastro, sessões,
//     anamnese, documentos e evoluções foi criada/alterada/apagada;
//  2) acontecimentos registrados pelo prontuário (aberto, evolução
//     criada/editada/excluída), com a descrição de cada um.
// ═══════════════════════════════════════════════

const paramsHist = new URLSearchParams(window.location.search);
const idHist = paramsHist.get("id");
const tipoHist = paramsHist.get("tipo") === "casal" ? "casal" : "paciente";

const CATEGORIAS = [
    { id: "tudo", nome: "Tudo" },
    { id: "prontuario", nome: "Prontuário" },
    { id: "sessoes", nome: "Sessões" },
    { id: "anamnese", nome: "Anamnese" },
    { id: "documentos", nome: "Documentos" },
    { id: "cadastro", nome: "Cadastro" },
    { id: "exclusoes", nome: "Exclusões" }
];

// nomes dos campos do cadastro como a Dra conhece
const NOMES_CAMPOS = {
    nomeCompleto: "nome", cpf: "CPF", rg: "RG", dataNascimento: "data de nascimento", idade: "idade",
    sexo: "sexo", profissao: "profissão", telefone: "telefone", email: "e-mail", contatoConf: "contato de confiança",
    cep: "CEP", endereco: "endereço", numero: "número", complemento: "complemento", bairro: "bairro",
    cidadeUf: "cidade", queixaPrincipal: "relato inicial", responsavel: "responsável", observacoes: "observações"
};

const ICONES = {
    "prontuario-aberto": "ti-eye", "evolucao-criada": "ti-notes", "evolucao-editada": "ti-pencil",
    "evolucao-excluida": "ti-trash", "sessao-criada": "ti-calendar-plus", "sessao-status": "ti-calendar-check",
    "sessao-alterada": "ti-calendar-event", "sessao-excluida": "ti-trash", "anamnese": "ti-clipboard-text",
    "documento-criado": "ti-file-text", "documento-alterado": "ti-file-pencil", "documento-excluido": "ti-trash",
    "cadastro-criado": "ti-user-plus", "cadastro": "ti-user-edit", "alta": "ti-door-exit", "lixeira": "ti-trash",
    "consulta": "ti-calendar-star", "outro": "ti-point", "excluido": "ti-trash"
};

const NOMES_STATUS = { realizada: "realizada", cancelada: "cancelada", agendada: "agendada", andamento: "em andamento", falta: "falta" };

let todosEventos = [];
let filtroAtual = "tudo";
let dadosHist = null;

function esc(t) {
    return String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// carimbo da sincronização: "000001790640000000:0001:abc123" → { ms, dispositivo }
// carimbos que começam com "!" são de dados que já existiam antes da sincronização (sem data)
function lerCarimbo(ts) {
    if (!ts || ts[0] === "!") return null;
    const partes = String(ts).split(":");
    const ms = Number(partes[0]);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return { ms, dispositivo: partes[2] || "" };
}

function nomeComputador(idDispositivo) {
    const nome = (dadosHist && dadosHist.dispositivos && dadosHist.dispositivos[idDispositivo]) || "";
    return nome || "Outro computador";
}

function dataBR(iso) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(iso || "")) return "";
    const [a, m, d] = iso.slice(0, 10).split("-");
    return `${d}/${m}/${a}`;
}

// ---------- descrição dos itens (pelo que existe hoje no cadastro) ----------
function acharItem(lista, sid) {
    const arr = Array.isArray(lista) ? lista : [];
    const i = arr.findIndex((it) => it && it._sid === sid);
    return i < 0 ? { item: null, indice: -1 } : { item: arr[i], indice: i };
}

function descSessao(sid) {
    const { item, indice } = acharItem(dadosHist.registro.sessoes, sid);
    if (!item) return "Sessão";
    const quando = [dataBR(item.data), item.hora].filter(Boolean).join(" às ");
    return `Sessão ${String(indice + 2).padStart(2, "0")}${quando ? ` (${quando})` : ""}`;
}

function descEvolucao(sid) {
    const { item } = acharItem(dadosHist.registro.evolucoes, sid);
    if (!item) return "Evolução";
    let quem = "";
    if (tipoHist === "casal") {
        const r = dadosHist.registro;
        quem = item.pessoa === "p1" ? (r.p1NomeCompleto || "Pessoa 1") : item.pessoa === "p2" ? (r.p2NomeCompleto || "Pessoa 2") : "registro conjunto";
    }
    const consulta = item.tipo === "consulta" ? " (1ª Consulta)" : "";
    return `Evolução${item.data ? ` da sessão de ${item.data}` : ""}${consulta}${quem ? ` — ${quem}` : ""}`;
}

function descDocumento(sid) {
    const { item } = acharItem(dadosHist.registro.documentos, sid);
    if (!item) return "Documento";
    return `Documento${item.titulo ? `: ${item.titulo}` : ""}`;
}

// ---------- 1) eventos a partir dos carimbos da sincronização ----------
function eventosDosCarimbos() {
    const { base, t, x } = dadosHist;
    const grupos = new Map(); // junta o que foi salvo de uma vez só
    const criacoes = new Set(); // carimbo + item criados (para não repetir "alterado")

    // criações primeiro
    Object.entries(t).forEach(([k, ts]) => {
        if (!k.endsWith("#c")) return;
        const c = lerCarimbo(ts);
        if (!c) return;
        const rel = k.slice(base.length, -2); // "" | "/sessoes/@sid" | "/evolucoes/@sid/anexos/@x"
        const partes = rel.split("/").filter(Boolean);
        if (!partes.length) {
            adicionar(grupos, `${ts}|cad`, { ms: c.ms, disp: c.dispositivo, cat: "cadastro", acao: "cadastro-criado", texto: "Paciente cadastrado" });
            criacoes.add(`${ts}|`);
            return;
        }
        if (partes.length !== 2) return; // itens dentro de itens (ex.: anexos) entram como alteração do item
        const lista = decodeURIComponent(partes[0]);
        const sid = partes[1].slice(1);
        criacoes.add(`${ts}|${lista}/${sid}`);
        if (lista === "evolucoes") adicionar(grupos, `${ts}|e${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "prontuario", acao: "evolucao-criada", texto: `${descEvolucao(sid)} criada`, sid });
        else if (lista === "sessoes") adicionar(grupos, `${ts}|s${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "sessoes", acao: "sessao-criada", texto: `${descSessao(sid)} adicionada` });
        else if (lista === "documentos") adicionar(grupos, `${ts}|d${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "documentos", acao: "documento-criado", texto: `${descDocumento(sid)} gerado` });
    });

    // alterações
    Object.entries(t).forEach(([k, ts]) => {
        if (k.endsWith("#c")) return;
        const c = lerCarimbo(ts);
        if (!c) return;
        const partes = k.slice(base.length).split("/").filter(Boolean);
        if (!partes.length) return;
        const topo = decodeURIComponent(partes[0]);

        if (["evolucoes", "sessoes", "documentos"].includes(topo)) {
            if (partes.length < 2 || !partes[1].startsWith("@")) return;
            const sid = partes[1].slice(1);
            if (criacoes.has(`${ts}|${topo}/${sid}`)) return; // faz parte da criação
            const campo = partes[2] ? decodeURIComponent(partes[2]) : "";
            if (topo === "evolucoes") {
                adicionar(grupos, `${ts}|e${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "prontuario", acao: "evolucao-editada", texto: `${descEvolucao(sid)} editada`, sid });
            } else if (topo === "sessoes") {
                if (campo === "status") {
                    const { item } = acharItem(dadosHist.registro.sessoes, sid);
                    const st = item ? (NOMES_STATUS[item.status] || item.status) : "";
                    adicionar(grupos, `${ts}|s${sid}st`, { ms: c.ms, disp: c.dispositivo, cat: "sessoes", acao: "sessao-status", texto: `${descSessao(sid)} marcada como ${st || "alterada"}` });
                } else {
                    adicionar(grupos, `${ts}|s${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "sessoes", acao: "sessao-alterada", texto: `${descSessao(sid)} alterada (data, hora ou detalhes)` });
                }
            } else {
                adicionar(grupos, `${ts}|d${sid}`, { ms: c.ms, disp: c.dispositivo, cat: "documentos", acao: "documento-alterado", texto: `${descDocumento(sid)} atualizado` });
            }
            return;
        }

        if (topo.startsWith("anamnese")) {
            adicionar(grupos, `${ts}|anamnese`, { ms: c.ms, disp: c.dispositivo, cat: "anamnese", acao: "anamnese", texto: "Anamnese alterada" });
            return;
        }
        if (topo === "consulta") {
            adicionar(grupos, `${ts}|consulta`, { ms: c.ms, disp: c.dispositivo, cat: "sessoes", acao: "consulta", texto: "1ª Consulta alterada (data, hora ou detalhes)" });
            return;
        }
        if (topo.startsWith("alta")) {
            const r = dadosHist.registro;
            adicionar(grupos, `${ts}|alta`, { ms: c.ms, disp: c.dispositivo, cat: "cadastro", acao: "alta", texto: r.alta ? "Alta registrada/alterada" : "Alta desfeita" });
            return;
        }
        if (topo === "excluido") {
            const r = dadosHist.registro;
            adicionar(grupos, `${ts}|lixeira`, { ms: c.ms, disp: c.dispositivo, cat: "exclusoes", acao: "lixeira", texto: r.excluido ? "Paciente enviado para a lixeira" : "Paciente restaurado da lixeira" });
            return;
        }
        if (partes.length === 1) {
            const g = adicionar(grupos, `${ts}|cad`, { ms: c.ms, disp: c.dispositivo, cat: "cadastro", acao: "cadastro", texto: "Cadastro alterado", campos: [] });
            if (g.campos && NOMES_CAMPOS[topo] && !g.campos.includes(NOMES_CAMPOS[topo])) g.campos.push(NOMES_CAMPOS[topo]);
            return;
        }
        adicionar(grupos, `${ts}|${topo}`, { ms: c.ms, disp: c.dispositivo, cat: "cadastro", acao: "outro", texto: "Cadastro alterado" });
    });

    // exclusões
    Object.entries(x).forEach(([k, ts]) => {
        const c = lerCarimbo(ts);
        if (!c) return;
        const partes = k.slice(base.length).split("/").filter(Boolean);
        if (partes.length !== 2) return;
        const lista = decodeURIComponent(partes[0]);
        const nomes = { evolucoes: ["Evolução excluída", "evolucao-excluida"], sessoes: ["Sessão excluída", "sessao-excluida"], documentos: ["Documento excluído", "documento-excluido"] };
        const [texto, acao] = nomes[lista] || [`Item excluído (${lista})`, "excluido"];
        adicionar(grupos, `${ts}|x${k}`, { ms: c.ms, disp: c.dispositivo, cat: "exclusoes", acao, texto, excluido: true, prontuario: lista === "evolucoes" });
    });

    return [...grupos.values()].map((g) => {
        if (g.campos && g.campos.length) g.texto = `Cadastro alterado (${g.campos.join(", ")})`;
        return g;
    });
}

function adicionar(grupos, chave, evento) {
    if (!grupos.has(chave)) grupos.set(chave, evento);
    return grupos.get(chave);
}

// ---------- 2) eventos registrados pelo prontuário ----------
function eventosRegistrados() {
    const TEXTOS = {
        "prontuario-aberto": (d) => d || "Prontuário aberto",
        "evolucao-criada": (d) => `${d || "Evolução"} criada`,
        "evolucao-editada": (d) => `${d || "Evolução"} editada`,
        "evolucao-excluida": (d) => `${d || "Evolução"} excluída`
    };
    return (dadosHist.eventos || []).filter((e) => TEXTOS[e.acao]).map((e) => ({
        ms: Date.parse(e.quando),
        disp: e.dispositivo,
        cat: e.acao === "evolucao-excluida" ? "exclusoes" : "prontuario",
        acao: e.acao,
        texto: TEXTOS[e.acao](e.descricao) + (e.acao === "prontuario-aberto" ? " (só leitura)" : ""),
        excluido: e.acao === "evolucao-excluida",
        prontuario: true,
        registrado: true
    })).filter((e) => Number.isFinite(e.ms));
}

// os dois registram a mesma evolução: fica o do prontuário (tem a descrição)
function juntarEventos(dosCarimbos, registrados) {
    const PAR = { "evolucao-criada": "evolucao-criada", "evolucao-editada": "evolucao-editada", "evolucao-excluida": "evolucao-excluida" };
    const restantes = dosCarimbos.filter((ev) => {
        if (!PAR[ev.acao]) return true;
        return !registrados.some((r) => r.acao === PAR[ev.acao] && Math.abs(r.ms - ev.ms) < 2 * 60 * 1000);
    });
    return [...restantes, ...registrados].sort((a, b) => b.ms - a.ms);
}

// ---------- tela ----------
function formatarDia(ms) {
    const txt = new Date(ms).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return txt.charAt(0).toUpperCase() + txt.slice(1);
}

function formatarHora(ms) {
    return new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatarDataHora(ms) {
    return `${new Date(ms).toLocaleDateString("pt-BR")} às ${formatarHora(ms)}`;
}

function eventoDoFiltro(ev) {
    if (filtroAtual === "tudo") return true;
    if (filtroAtual === "exclusoes") return !!ev.excluido || ev.cat === "exclusoes";
    if (filtroAtual === "prontuario") return ev.cat === "prontuario" || !!ev.prontuario;
    return ev.cat === filtroAtual;
}

function renderResumo() {
    const abertos = todosEventos.filter((e) => e.acao === "prontuario-aberto");
    const alteracoes = todosEventos.filter((e) => ["evolucao-criada", "evolucao-editada", "evolucao-excluida"].includes(e.acao));
    const evolucoes = (dadosHist.registro.evolucoes || []).length;
    const excluidas = Object.keys(dadosHist.x).filter((k) => k.slice(dadosHist.base.length).startsWith("/evolucoes/@")).length;

    const caixa = (titulo, valor, detalhe) => `<div><span>${titulo}</span><b>${valor}</b><small>${detalhe}</small></div>`;
    document.getElementById("resumoHistorico").innerHTML =
        caixa("Último acesso ao prontuário",
            abertos.length ? formatarDataHora(abertos[0].ms) : "Ainda sem registro",
            abertos.length ? esc(nomeComputador(abertos[0].disp)) : "começa a contar a partir desta versão") +
        caixa("Última alteração no prontuário",
            alteracoes.length ? formatarDataHora(alteracoes[0].ms) : "Nenhuma registrada",
            alteracoes.length ? esc(nomeComputador(alteracoes[0].disp)) : "&nbsp;") +
        caixa("Evoluções registradas", String(evolucoes),
            excluidas ? `${excluidas} excluída${excluidas > 1 ? "s" : ""}` : "nenhuma excluída");
}

function renderFiltros() {
    const barra = document.getElementById("filtrosHistorico");
    barra.innerHTML = CATEGORIAS.map((c) =>
        `<button type="button" data-filtro="${c.id}" class="${c.id === filtroAtual ? "ativo" : ""}">${c.nome}</button>`).join("");
}

function renderLista() {
    const corpo = document.getElementById("listaHistorico");
    const lista = todosEventos.filter(eventoDoFiltro);
    if (!lista.length) {
        corpo.innerHTML = `<tr><td colspan="3" class="vazio">Nada registrado${filtroAtual === "tudo" ? "" : " nesta categoria"}.</td></tr>`;
        return;
    }
    let diaAtual = "";
    corpo.innerHTML = lista.map((ev) => {
        const dia = formatarDia(ev.ms);
        let linha = "";
        if (dia !== diaAtual) {
            diaAtual = dia;
            linha += `<tr class="dia"><td colspan="3">${esc(dia)}</td></tr>`;
        }
        const classe = ev.excluido ? "excluido" : ev.acao === "prontuario-aberto" ? "aberto" : "";
        linha += `<tr class="${classe}">
            <td class="quando">${formatarHora(ev.ms)}</td>
            <td><i class="ti ${ICONES[ev.acao] || "ti-point"}"></i>${esc(ev.texto)}</td>
            <td class="onde">${esc(nomeComputador(ev.disp))}</td>
        </tr>`;
        return linha;
    }).join("");
}

async function iniciarHistorico() {
    const titulo = document.getElementById("tituloHistorico");
    const aviso = (msg) => { document.getElementById("conteudoHistorico").innerHTML = `<p class="vazio">${msg}</p>`; };

    if (!window.historicoPaciente) { aviso("O histórico não está disponível nesta versão."); return; }
    dadosHist = await window.historicoPaciente.dados(tipoHist, idHist);
    if (!dadosHist || dadosHist.indisponivel || dadosHist.erro) { aviso("Não foi possível carregar o histórico agora."); return; }
    if (dadosHist.naoEncontrado) { aviso("Paciente não encontrado."); return; }

    const r = dadosHist.registro;
    const nome = tipoHist === "casal" ? `${r.p1NomeCompleto || "?"} e ${r.p2NomeCompleto || "?"}` : (r.nomeCompleto || "");
    titulo.textContent = `Histórico — ${nome}`;

    todosEventos = juntarEventos(eventosDosCarimbos(), eventosRegistrados());
    renderResumo();
    renderFiltros();
    renderLista();
}

document.getElementById("filtrosHistorico").addEventListener("click", (e) => {
    const botao = e.target.closest("button[data-filtro]");
    if (!botao) return;
    filtroAtual = botao.dataset.filtro;
    renderFiltros();
    renderLista();
});

document.getElementById("btnVoltar").addEventListener("click", () => {
    window.location.href = `ficha.html?id=${encodeURIComponent(idHist)}`;
});

iniciarHistorico();
