// ═══════════════════════════════════════════════
// AVALIAÇÃO PSICOLÓGICA (tela Documentos) — tipo interno "livre"
// Tipo "bloco de notas": a Dra escolhe o título e escreve o texto livremente,
// podendo dividir em partes com subtítulos. Só para pacientes cadastrados:
// o PDF fica guardado em Sessões → Documentos do paciente, como os outros.
// Usa as variáveis de documentos.js: inputPaciente, tipoDocumento, mapaOpcoes,
// pacientes, casais, marcarEdicao, encerrarEdicao, destinoDaSelecao, hojeISO,
// CAMPOS_EDICAO, escaparTexto.
// ═══════════════════════════════════════════════

const camposLivre = document.getElementById("camposLivre");
const lvSecoes = document.getElementById("lvSecoes");

// caixa de texto cresce junto com as linhas (sem espaço em branco sobrando)
function ajustarAlturaLivre(caixa) {
    caixa.style.height = "auto";
    caixa.style.height = `${Math.max(caixa.scrollHeight + 2, 72)}px`;
}

// uma parte do documento: subtítulo (opcional) + texto
function adicionarSecaoLivre(secao = {}, foco = false) {
    const bloco = document.createElement("div");
    bloco.className = "livre-secao";
    bloco.innerHTML = `
        <div class="livre-secao-topo">
            <input type="text" class="lv-subtitulo" placeholder="Subtítulo (opcional) — ex.: Achados da avaliação"
                value="${escaparTexto(secao.subtitulo || "")}">
            <button type="button" class="lv-remover" title="Excluir esta parte"><i class="ti ti-trash"></i></button>
        </div>
        <textarea class="lv-texto" rows="3" placeholder="Escreva aqui...">${escaparTexto(secao.texto || "")}</textarea>`;
    lvSecoes.appendChild(bloco);

    const caixa = bloco.querySelector(".lv-texto");
    caixa.addEventListener("input", () => ajustarAlturaLivre(caixa));
    bloco.querySelector(".lv-remover").addEventListener("click", () => {
        bloco.remove();
        if (!lvSecoes.children.length) adicionarSecaoLivre();
        atualizarBotoesRemoverLivre();
    });
    requestAnimationFrame(() => ajustarAlturaLivre(caixa));
    atualizarBotoesRemoverLivre();
    if (foco) bloco.querySelector(".lv-subtitulo").focus();
}

// com uma parte só, não mostra a lixeira
function atualizarBotoesRemoverLivre() {
    const blocos = lvSecoes.querySelectorAll(".livre-secao");
    blocos.forEach(b => { b.querySelector(".lv-remover").style.visibility = blocos.length > 1 ? "visible" : "hidden"; });
}

function lerSecoesLivre() {
    return [...lvSecoes.querySelectorAll(".livre-secao")].map(b => ({
        subtitulo: b.querySelector(".lv-subtitulo").value.trim(),
        texto: b.querySelector(".lv-texto").value.trim()
    })).filter(s => s.subtitulo || s.texto);
}

function limparDocumentoLivre() {
    document.getElementById("lvTitulo").value = ""; // título livre: a Dra escreve o que quiser
    document.getElementById("lvData").value = hojeISO();
    lvSecoes.innerHTML = "";
    adicionarSecaoLivre();
}

// títulos já usados (tirados dos documentos livres já gerados) para escolher na lista
function atualizarTitulosLivre() {
    const titulos = new Set();
    [...(pacientes || []), ...(casais || [])].forEach(r => {
        (r.documentos || []).forEach(d => {
            if (d.tipo === "livre" && d.dados && d.dados.titulo) titulos.add(d.dados.titulo);
        });
    });
    const lista = document.getElementById("listaTitulosLivre");
    lista.innerHTML = "";
    [...titulos].sort((a, b) => a.localeCompare(b, "pt-BR")).forEach(t => {
        const o = document.createElement("option");
        o.value = t;
        lista.appendChild(o);
    });
}

function mostrarCamposLivre() {
    const ativo = tipoDocumento.value === "livre";
    camposLivre.style.display = ativo ? "block" : "none";
    if (ativo) {
        if (!lvSecoes.children.length) limparDocumentoLivre();
        atualizarTitulosLivre();
    }
}

tipoDocumento.addEventListener("change", mostrarCamposLivre);
document.getElementById("btnLvAdicionarSecao").addEventListener("click", () => adicionarSecaoLivre({}, true));

// abrir para editar (pela tela Sessões): campos simples entram pelo CAMPOS_EDICAO,
// as partes do texto entram aqui
CAMPOS_EDICAO.livre = [["titulo", "lvTitulo"], ["data", "lvData"], ["cidadeEstado", "cidadeEstado"]];

function aposAbrirLivreParaEditar(dados) {
    lvSecoes.innerHTML = "";
    const secoes = Array.isArray(dados.secoes) && dados.secoes.length ? dados.secoes : [{}];
    secoes.forEach(s => adicionarSecaoLivre(s));
}

function gerarDocumentoLivre() {
    const campoTitulo = document.getElementById("lvTitulo");
    const titulo = campoTitulo.value.trim();
    const selecao = mapaOpcoes[inputPaciente.value.trim()];
    const secoes = lerSecoesLivre();

    inputPaciente.classList.toggle("campo-faltando", !selecao);
    campoTitulo.classList.toggle("campo-faltando", !titulo);
    if (!selecao) {
        mostrarMensagem("Escolha um paciente cadastrado na lista.", "warning");
        return;
    }
    if (!titulo) {
        mostrarMensagem("Escreva o título do documento.", "warning");
        return;
    }
    if (!secoes.length) {
        mostrarMensagem("Escreva o texto do documento.", "warning");
        return;
    }

    const lista = selecao.origem === "casal" ? casais : pacientes;
    const registro = lista.find(r => String(r.id) === String(selecao.id));
    if (!registro) {
        mostrarMensagem("Paciente não encontrado!", "error");
        return;
    }
    const nomeCompleto = selecao.origem === "casal"
        ? (selecao.pessoa === "p1" ? registro.p1NomeCompleto : registro.p2NomeCompleto) || "-"
        : registro.nomeCompleto;

    const dados = {
        tipo: "livre",
        tituloDocumento: titulo,   // nome com que fica guardado em Sessões → Documentos
        titulo,
        data: document.getElementById("lvData").value,
        secoes,
        pacienteId: selecao.id,
        destino: destinoDaSelecao(selecao),
        nomeCompleto,
        cidadeEstado: document.getElementById("cidadeEstado").value.trim()
    };

    marcarEdicao(dados);
    localStorage.setItem("documentoTemp", JSON.stringify(dados));
    window.open("imprimir-documento.html", "_blank");
    encerrarEdicao();
    limparDocumentoLivre();
}

mostrarCamposLivre();
