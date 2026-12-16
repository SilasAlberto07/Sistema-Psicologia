/**
 * sincronizacao.js
 * -----------------------------------------------------------------------
 * Sincroniza os dados entre computadores usando uma pasta do Google Drive
 * (ou qualquer pasta sincronizada), sem servidor.
 *
 *  - Cada computador grava SÓ o seu próprio arquivo:  sync-<id>.psisync
 *    (criptografado com a mesma senha dos backups). Como ninguém escreve no
 *    arquivo do outro, o Google Drive não cria conflitos.
 *  - De tempos em tempos (e ao salvar algo), cada computador lê os arquivos
 *    dos outros e JUNTA com os seus dados item por item (ver merge.js).
 *  - Antes de juntar, guarda uma cópia de segurança dos dados daqui.
 *
 * Só pacientes, casais, financeiro, empresas e recibos são sincronizados. A senha de login
 * continua separada em cada computador.
 * -----------------------------------------------------------------------
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');
const M = require('./merge');

const CHAVES_SINCRONIZADAS = ['pacientes', 'casais', 'financeiro', 'empresas', 'recibos', 'historicoAcessos', 'agendaAvulsa']; // agendaAvulsa = agendamentos de quem ainda não tem cadastro (Sessões → Agenda)
// empresas = Psicologia Organizacional; recibos = recibos de quem não tem cadastro; historicoAcessos = histórico do paciente (prontuário aberto/salvo/excluído)
const CHAVE_HISTORICO = 'historicoAcessos';
const LIMITE_EVENTOS_HISTORICO = 5000; // guarda os mais recentes (lista menor = sincronização mais leve)
const ESPERA_ENVIO_HISTORICO_MS = 10 * 60 * 1000; // só histórico mudou: envia junto com a próxima alteração de verdade, ou em até 10 min
const FORMATO = 1;
const EXTENSAO = '.psisync';
const INTERVALO_LEITURA_MS = 45 * 1000;   // lê os outros computadores a cada 45s
const ESPERA_ENVIO_MS = 4 * 1000;         // espera 4s de "silêncio" antes de enviar
const LEITURAS_GUARDADAS_POR_TELA = 6;
const COPIAS_ANTES_DE_JUNTAR = 30;
const NOME_PASTA_SUGERIDA = 'Sistema Psicologia - Sincronizacao';

// ------------------------------------------------------------------
// Criptografia (AES-256-GCM, mesma ideia dos backups)
// ------------------------------------------------------------------
const MAGICO = Buffer.from('PSISYNC1');
const cacheChaves = new Map();

function derivarChave(senha, sal) {
    const id = crypto.createHash('sha256').update(senha).update(sal).digest('hex');
    if (!cacheChaves.has(id)) {
        if (cacheChaves.size > 50) cacheChaves.clear();
        cacheChaves.set(id, crypto.scryptSync(senha, sal, 32));
    }
    return cacheChaves.get(id);
}

function cifrar(buffer, senha) {
    const sal = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const cifra = crypto.createCipheriv('aes-256-gcm', derivarChave(senha, sal), iv);
    const corpo = Buffer.concat([cifra.update(buffer), cifra.final()]);
    return Buffer.concat([MAGICO, sal, iv, cifra.getAuthTag(), corpo]);
}

function decifrar(buffer, senha) {
    if (buffer.length < 52 || !buffer.subarray(0, 8).equals(MAGICO)) {
        throw new Error('arquivo de sincronização inválido');
    }
    const sal = buffer.subarray(8, 24);
    const iv = buffer.subarray(24, 36);
    const tag = buffer.subarray(36, 52);
    const decifra = crypto.createDecipheriv('aes-256-gcm', derivarChave(senha, sal), iv);
    decifra.setAuthTag(tag);
    try {
        return Buffer.concat([decifra.update(buffer.subarray(52)), decifra.final()]);
    } catch (e) {
        throw new Error('SENHA_DIFERENTE');
    }
}

// ------------------------------------------------------------------
// Onde fica o Google Drive neste computador (para sugerir a pasta)
// ------------------------------------------------------------------
function detectarGoogleDrive() {
    const nomes = ['Meu Drive', 'My Drive'];
    const candidatos = [];

    if (process.platform === 'win32') {
        for (const letra of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
            for (const n of nomes) candidatos.push(`${letra}:\\${n}`);
        }
        for (const n of nomes) candidatos.push(path.join(os.homedir(), 'Google Drive', n));
        candidatos.push(path.join(os.homedir(), 'Google Drive'));
    } else if (process.platform === 'darwin') {
        const nuvem = path.join(os.homedir(), 'Library', 'CloudStorage');
        try {
            fs.readdirSync(nuvem)
                .filter((d) => d.startsWith('GoogleDrive'))
                .forEach((d) => nomes.forEach((n) => candidatos.push(path.join(nuvem, d, n))));
        } catch (_) { /* sem Google Drive */ }
        for (const n of nomes) candidatos.push(path.join('/Volumes', 'GoogleDrive', n));
    }

    for (const c of candidatos) {
        try {
            if (fs.statSync(c).isDirectory()) return c;
        } catch (_) { /* não existe */ }
    }
    return null;
}

// ------------------------------------------------------------------
// Serviço de sincronização
// ------------------------------------------------------------------
function criarSincronizacao({ db, log, pastaDadosApp, versaoApp, senha, senhasConhecidas, aoAtualizarDados, fazerBackup }) {
    // "senha" pode ser um texto ou uma função que devolve a senha na hora.
    // Com a função, uma senha configurada depois (em Configurações) já vale
    // sem precisar reiniciar o programa.
    const lerSenha = typeof senha === 'function' ? senha : () => senha;

    // Todas as senhas que este computador conhece: a atual + as antigas
    // (depois de trocar a senha, ainda dá para ler o arquivo do outro
    // computador enquanto ele não foi atualizado para a senha nova).
    const lerSenhasConhecidas = () => {
        const lista = typeof senhasConhecidas === 'function' ? senhasConhecidas() : [lerSenha()];
        return [...new Set((lista || []).filter(Boolean))];
    };

    // tenta abrir um arquivo cifrado com cada senha da lista
    function decifrarComAlguma(bruto, senhas) {
        let diferente = false;
        for (const s of senhas) {
            try {
                return decifrar(bruto, s);
            } catch (e) {
                if (e.message !== 'SENHA_DIFERENTE') throw e;
                diferente = true;
            }
        }
        throw new Error(diferente ? 'SENHA_DIFERENTE' : 'SEM_SENHA');
    }

    db.exec(`
        CREATE TABLE IF NOT EXISTS sync_meta (chave TEXT PRIMARY KEY, meta TEXT);
        CREATE TABLE IF NOT EXISTS config_local (chave TEXT PRIMARY KEY, valor TEXT);
    `);

    const stmtLer = db.prepare('SELECT valor FROM armazenamento WHERE chave = ?');
    const stmtGravar = db.prepare(`
        INSERT INTO armazenamento (chave, valor) VALUES (?, ?)
        ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor
    `);
    const stmtLerMeta = db.prepare('SELECT meta FROM sync_meta WHERE chave = ?');
    const stmtGravarMeta = db.prepare(`
        INSERT INTO sync_meta (chave, meta) VALUES (?, ?)
        ON CONFLICT(chave) DO UPDATE SET meta = excluded.meta
    `);
    const stmtLerConfig = db.prepare('SELECT valor FROM config_local WHERE chave = ?');
    const stmtGravarConfig = db.prepare(`
        INSERT INTO config_local (chave, valor) VALUES (?, ?)
        ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor
    `);

    const config = {
        ler(chave, padrao = null) {
            const l = stmtLerConfig.get(chave);
            if (!l) return padrao;
            try { return JSON.parse(l.valor); } catch (_) { return padrao; }
        },
        gravar(chave, valor) {
            stmtGravarConfig.run(chave, JSON.stringify(valor));
        },
    };

    // identidade deste computador
    let idDispositivo = config.ler('dispositivo_id');
    if (!idDispositivo) {
        idDispositivo = crypto.randomBytes(5).toString('hex');
        config.gravar('dispositivo_id', idDispositivo);
    }
    const nomeDispositivo = `${process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows' : process.platform} (${os.hostname()})`;
    const relogio = M.criarRelogio(idDispositivo);
    const arquivoProprio = `sync-${idDispositivo}${EXTENSAO}`;

    const estado = {
        ultimoEnvio: config.ler('ultimo_envio'),
        ultimaRecepcao: config.ler('ultima_recepcao'),
        ultimoErro: null,
        senhaDiferente: false, // o outro computador usa uma senha que este não conhece
        sincronizando: false,
    };

    // ---------------- dados locais ----------------
    function lerChave(chave) {
        const l = stmtLer.get(chave);
        let valor = [];
        if (l && l.valor) {
            try { valor = JSON.parse(l.valor); } catch (_) { valor = []; }
        }
        if (valor === null || valor === undefined) valor = [];
        const lm = stmtLerMeta.get(chave);
        const meta = lm ? JSON.parse(lm.meta) : null;
        return { valor, meta };
    }

    const salvarVarias = db.transaction((itens) => {
        itens.forEach(({ chave, valor, meta }) => {
            stmtGravar.run(chave, JSON.stringify(valor));
            stmtGravarMeta.run(chave, JSON.stringify(meta));
        });
    });

    // Primeira vez com a sincronização: prepara os dados que já existiam
    (function prepararDadosExistentes() {
        const preparar = [];
        CHAVES_SINCRONIZADAS.forEach((chave) => {
            const { valor, meta } = lerChave(chave);
            if (!meta) {
                const r = M.prepararChave(chave, valor, null);
                preparar.push({ chave, valor: r.valor, meta: r.meta });
            } else {
                relogio.observar(M.maiorCarimbo(meta));
            }
        });
        if (preparar.length) {
            salvarVarias(preparar);
            log.info(`[sync] Dados preparados para sincronização: ${preparar.map((p) => p.chave).join(', ')}`);
        }
    })();

    // ---------------- leituras das telas (para a junção de 3 vias) ----------------
    // Guardamos o que cada tela LEU, para saber exatamente o que ela mudou
    // quando mandar salvar (e não desfazer o que chegou do outro computador).
    const leiturasPorTela = new Map(); // idTela -> Map(chave -> [{valor, meta}])

    function registrarLeitura(idTela, chave) {
        if (!CHAVES_SINCRONIZADAS.includes(chave)) return;
        const { valor, meta } = lerChave(chave);
        if (!leiturasPorTela.has(idTela)) leiturasPorTela.set(idTela, new Map());
        const porChave = leiturasPorTela.get(idTela);
        const lista = porChave.get(chave) || [];
        lista.push({ valor, meta: meta || M.metaVazio() });
        while (lista.length > LEITURAS_GUARDADAS_POR_TELA) lista.shift();
        porChave.set(chave, lista);
    }

    function esquecerTela(idTela) {
        leiturasPorTela.delete(idTela);
    }

    function ehSincronizada(chave) {
        return CHAVES_SINCRONIZADAS.includes(chave);
    }

    /** Uma tela mandou salvar uma chave sincronizada. */
    function gravar(idTela, chave, textoValor, opcoes = {}) {
        let novo;
        try { novo = JSON.parse(textoValor); } catch (_) { novo = null; }
        if (novo === null || novo === undefined) novo = [];

        const atual = lerChave(chave);
        const metaAtual = atual.meta || M.metaVazio();

        // base = a leitura desta tela mais parecida com o que ela mandou salvar
        const leituras = (leiturasPorTela.get(idTela) || new Map()).get(chave) || [];
        let base = { valor: atual.valor, meta: metaAtual };
        let menor = Infinity;
        [...leituras].reverse().forEach((l) => {
            const n = M.contarDiferencas(chave, l.valor, novo);
            if (n < menor) { menor = n; base = l; }
        });

        const r = M.gravacaoLocal(chave, atual.valor, metaAtual, base.valor, base.meta, novo, relogio.agora());
        salvarVarias([{ chave, valor: r.valor, meta: r.meta }]);

        // a próxima gravação desta tela parte do que ela tem na memória
        if (!leiturasPorTela.has(idTela)) leiturasPorTela.set(idTela, new Map());
        leiturasPorTela.get(idTela).set(chave, [{ valor: r.valorTela, meta: r.metaTela }]);

        if (r.renumerados.length) {
            log.info('[sync] Códigos repetidos corrigidos:', r.renumerados);
            aoAtualizarDados({ renumerados: r.renumerados, origem: 'local' });
        }
        if (opcoes.envioSemPressa) agendarEnvioSemPressa();
        else agendarEnvio();
    }

    /**
     * Restaura uma chave a partir de um backup, SEM apagar o que é novo
     * (ver uniaoParaRestaurar em merge.js). Entra como uma alteração feita
     * agora neste computador, então também vale no outro computador.
     * Devolve quantas alterações foram feitas (0 = nada para restaurar).
     */
    function restaurarChave(chave, valorBackup, metaBackup) {
        const atual = lerChave(chave);
        const metaAtual = atual.meta || M.metaVazio();
        if (metaBackup) relogio.observar(M.maiorCarimbo(metaBackup));

        const { novo, metaBase } = M.uniaoParaRestaurar(chave, atual.valor, metaAtual, valorBackup, metaBackup);
        const r = M.gravacaoLocal(chave, atual.valor, metaAtual, atual.valor, metaBase, novo, relogio.agora());
        if (r.mudancas === 0) return 0;

        salvarVarias([{ chave, valor: r.valor, meta: r.meta }]);

        // as telas abertas leram a versão antiga — esquece, elas vão recarregar
        leiturasPorTela.forEach((porChave) => porChave.delete(chave));

        if (r.renumerados.length) {
            log.info('[sync] Códigos repetidos corrigidos na restauração:', r.renumerados);
        }
        agendarEnvio();
        return r.mudancas;
    }

    // ---------------- pasta de sincronização ----------------
    function pasta() {
        return config.ler('pasta_sync');
    }

    function definirPasta(novaPasta) {
        if (novaPasta) {
            fs.mkdirSync(novaPasta, { recursive: true });
            config.gravar('pasta_sync', novaPasta);
            log.info('[sync] Pasta de sincronização:', novaPasta);
        } else {
            config.gravar('pasta_sync', null);
            log.info('[sync] Sincronização desativada.');
        }
        estado.ultimoErro = null;
        estado.senhaDiferente = false;
    }

    function pastaSugerida() {
        const drive = detectarGoogleDrive();
        return drive ? path.join(drive, NOME_PASTA_SUGERIDA) : null;
    }

    // ---------------- conferência da senha com os outros computadores ----------------
    /**
     * Abre (só lê, não grava nada) os arquivos dos OUTROS computadores na
     * pasta de sincronização e diz se alguma das senhas da lista abre.
     *   resultado: 'sem-pasta' | 'pasta-inacessivel' | 'sem-outros' | 'confere' | 'diferente'
     */
    async function verificarSenhas(senhas) {
        const p = pasta();
        if (!p) return { resultado: 'sem-pasta' };
        const lista = [...new Set((senhas || []).filter(Boolean))];

        let arquivos;
        try {
            arquivos = await fs.promises.readdir(p);
        } catch (_) {
            return { resultado: 'pasta-inacessivel' };
        }

        let diferentes = 0;
        for (const arq of arquivos) {
            const m = arq.match(/^sync-([a-f0-9]+)\.psisync$/);
            if (!m || m[1] === idDispositivo) continue;
            let bruto;
            try { bruto = await fs.promises.readFile(path.join(p, arq)); } catch (_) { continue; }
            let incompleto = false;
            for (const s of lista) {
                try {
                    decifrar(bruto, s);
                    return { resultado: 'confere' };
                } catch (e) {
                    if (e.message !== 'SENHA_DIFERENTE') { incompleto = true; break; } // arquivo incompleto: ignora
                }
            }
            if (lista.length && !incompleto) diferentes++;
        }
        return { resultado: diferentes > 0 ? 'diferente' : 'sem-outros' };
    }

    /** Confere UMA senha digitada com os arquivos dos outros computadores. */
    function testarSenha(senhaDigitada) {
        return verificarSenhas([senhaDigitada]);
    }

    /** Confere as senhas que este computador já conhece (atual + antigas). */
    function testarSenhasConhecidas() {
        return verificarSenhas(lerSenhasConhecidas());
    }

    // ---------------- envio ----------------
    let timerEnvio = null;
    function agendarEnvio() {
        if (!pasta()) return;
        clearTimeout(timerEnvio);
        timerEnvio = setTimeout(() => {
            enviar().catch((e) => registrarErro('envio', e));
        }, ESPERA_ENVIO_MS);
    }

    // Para o que não tem pressa (histórico de acessos): não dispara um envio
    // completo a cada prontuário aberto. Vai junto com o próximo envio normal,
    // ou sozinho depois de ESPERA_ENVIO_HISTORICO_MS, ou ao fechar o sistema.
    let timerEnvioSemPressa = null;
    function agendarEnvioSemPressa() {
        if (!pasta() || timerEnvioSemPressa) return;
        timerEnvioSemPressa = setTimeout(() => {
            timerEnvioSemPressa = null;
            enviar().catch((e) => registrarErro('envio', e));
        }, ESPERA_ENVIO_HISTORICO_MS);
    }

    function montarPacote() {
        const chaves = {};
        CHAVES_SINCRONIZADAS.forEach((chave) => {
            const { valor, meta } = lerChave(chave);
            chaves[chave] = { valor, meta: meta || M.metaVazio() };
        });
        return {
            formato: FORMATO,
            dispositivo: idDispositivo,
            nome: nomeDispositivo,
            versaoApp,
            geradoEm: new Date().toISOString(),
            chaves,
        };
    }

    async function enviar() {
        const p = pasta();
        if (!p) return;
        const senhaAtual = lerSenha();
        if (!senhaAtual) throw new Error('SEM_SENHA');
        fs.mkdirSync(p, { recursive: true });

        // Nunca grava com uma senha que o outro computador não reconhece:
        // isso faria o outro computador parar de sincronizar.
        const conferencia = await verificarSenhas(lerSenhasConhecidas());
        if (conferencia.resultado === 'diferente') throw new Error('SENHA_DIFERENTE');

        // este envio já leva tudo, inclusive o histórico que estava esperando
        clearTimeout(timerEnvioSemPressa);
        timerEnvioSemPressa = null;

        const pacote = montarPacote();
        const conteudo = cifrar(zlib.gzipSync(Buffer.from(JSON.stringify(pacote))), senhaAtual);
        const temporario = path.join(p, `.${arquivoProprio}.tmp`);
        const final = path.join(p, arquivoProprio);
        await fs.promises.writeFile(temporario, conteudo);
        await fs.promises.rename(temporario, final);

        estado.ultimoEnvio = new Date().toISOString();
        config.gravar('ultimo_envio', estado.ultimoEnvio);
    }

    // ---------------- recepção ----------------
    function copiaDeSegurancaAntesDeJuntar(motivo) {
        try {
            const dir = path.join(pastaDadosApp, 'sincronizacao-copias');
            fs.mkdirSync(dir, { recursive: true });
            const dados = {};
            CHAVES_SINCRONIZADAS.forEach((c) => { dados[c] = lerChave(c); });
            const nome = `antes-de-juntar-${new Date().toISOString().replace(/[:.]/g, '-')}.psisync`;
            const senhaAtual = lerSenha();
            const conteudo = senhaAtual
                ? cifrar(zlib.gzipSync(Buffer.from(JSON.stringify({ motivo, dados }))), senhaAtual)
                : zlib.gzipSync(Buffer.from(JSON.stringify({ motivo, dados })));
            fs.writeFileSync(path.join(dir, nome), conteudo);

            const antigas = fs.readdirSync(dir).filter((f) => f.startsWith('antes-de-juntar-')).sort();
            antigas.slice(0, Math.max(0, antigas.length - COPIAS_ANTES_DE_JUNTAR))
                .forEach((f) => fs.rmSync(path.join(dir, f), { force: true }));
        } catch (e) {
            log.error('[sync] Não foi possível guardar a cópia de segurança antes de juntar:', e);
            throw e; // sem cópia de segurança, não junta
        }
    }

    async function receber() {
        const p = pasta();
        if (!p) return { mudou: false };
        const senhaAtual = lerSenha();
        if (!senhaAtual) throw new Error('SEM_SENHA');
        const senhas = lerSenhasConhecidas();

        let arquivos;
        try {
            arquivos = await fs.promises.readdir(p);
        } catch (e) {
            throw new Error('PASTA_INACESSIVEL');
        }

        const pares = config.ler('pares', {});
        let mudouAlgo = false;
        let mudouDadosDeVerdade = false; // algo além do histórico de acessos
        const renumerados = [];

        for (const arq of arquivos) {
            const m = arq.match(/^sync-([a-f0-9]+)\.psisync$/);
            if (!m || m[1] === idDispositivo) continue;
            const idPar = m[1];
            const caminho = path.join(p, arq);

            let info;
            try { info = await fs.promises.stat(caminho); } catch (_) { continue; }
            const par = pares[idPar] || {};
            if (par.mtimeMs === info.mtimeMs && par.tamanho === info.size) continue; // nada novo

            let pacote;
            try {
                const bruto = await fs.promises.readFile(caminho);
                pacote = JSON.parse(zlib.gunzipSync(decifrarComAlguma(bruto, senhas)).toString('utf8'));
            } catch (e) {
                if (e.message === 'SENHA_DIFERENTE') throw e;
                log.warn(`[sync] Arquivo ${arq} ainda incompleto ou inválido, tento de novo depois:`, e.message);
                continue;
            }
            if (!pacote || pacote.formato !== FORMATO || !pacote.chaves) {
                log.warn(`[sync] Arquivo ${arq} de formato desconhecido (versão ${pacote && pacote.versaoApp}). Atualize o sistema nos dois computadores.`);
                continue;
            }

            // primeira vez juntando com este computador → backup completo antes
            if (!par.jaJuntou && fazerBackup) {
                try { await fazerBackup(); } catch (e) { log.error('[sync] Backup antes da primeira junção falhou:', e); }
            }

            // ----- junção (sem "await" daqui até salvar: nada muda no meio) -----
            const resultados = [];
            let mudouDesteArquivo = false;
            let mudouSoHistorico = true;
            CHAVES_SINCRONIZADAS.forEach((chave) => {
                const remoto = pacote.chaves[chave];
                if (!remoto) return;
                relogio.observar(M.maiorCarimbo(remoto.meta || M.metaVazio()));
                const local = lerChave(chave);
                const r = M.juntarRemoto(chave, local.valor, local.meta || M.metaVazio(),
                    remoto.valor || [], remoto.meta || M.metaVazio(), relogio.agora());
                if (r.mudou) {
                    mudouDesteArquivo = true;
                    if (chave !== CHAVE_HISTORICO) mudouSoHistorico = false;
                }
                renumerados.push(...r.renumerados);
                resultados.push({ chave, valor: r.valor, meta: r.meta });
            });

            // cópia de segurança só quando chegam dados de pacientes/financeiro/etc.
            // (só o histórico de acessos mudou: não precisa, e pesava no computador)
            if (mudouDesteArquivo && !mudouSoHistorico) {
                copiaDeSegurancaAntesDeJuntar(`dados recebidos de ${pacote.nome}`);
            }
            salvarVarias(resultados);
            mudouAlgo = mudouAlgo || mudouDesteArquivo;
            if (mudouDesteArquivo && !mudouSoHistorico) mudouDadosDeVerdade = true;

            pares[idPar] = {
                ...par,
                nome: pacote.nome,
                versaoApp: pacote.versaoApp,
                geradoEm: pacote.geradoEm,
                mtimeMs: info.mtimeMs,
                tamanho: info.size,
                jaJuntou: true,
                recebidoEm: new Date().toISOString(),
            };
            config.gravar('pares', pares);
            log.info(`[sync] Recebido de ${pacote.nome} (gerado em ${pacote.geradoEm})${mudouDesteArquivo ? ' — dados atualizados' : ' — nada novo'}`);
        }

        estado.ultimaRecepcao = new Date().toISOString();
        config.gravar('ultima_recepcao', estado.ultimaRecepcao);

        if (mudouDadosDeVerdade || renumerados.length) {
            aoAtualizarDados({ renumerados, origem: 'remoto' }); // telas atualizam / mostram aviso
            agendarEnvio(); // espalha o resultado da junção
        } else if (mudouAlgo) {
            agendarEnvioSemPressa(); // só histórico: sem recarregar telas e sem pressa
        }
        return { mudou: mudouAlgo };
    }

    // ---------------- ciclo ----------------
    function registrarErro(onde, e) {
        const mensagens = {
            SEM_SENHA: 'A senha de criptografia não está configurada neste computador.',
            SENHA_DIFERENTE: 'O outro computador usa uma senha do backup diferente (ela pode ter sido trocada lá). Vá em "Senha do backup" → "Trocar senha do backup" e digite a mesma senha do outro computador.',
            PASTA_INACESSIVEL: 'Não foi possível acessar a pasta de sincronização. Verifique se o Google Drive está aberto.',
        };
        estado.ultimoErro = mensagens[e.message] || `Erro na sincronização (${onde}): ${e.message}`;
        if (e.message === 'SENHA_DIFERENTE') estado.senhaDiferente = true;
        log.error(`[sync] Erro (${onde}):`, e);
    }

    async function sincronizarAgora() {
        if (!pasta()) return status();
        if (estado.sincronizando) return status();
        estado.sincronizando = true;
        let deuErro = false;
        // receber e enviar são independentes: se um falhar, o outro ainda acontece
        try {
            await receber();
        } catch (e) {
            deuErro = true;
            registrarErro('recepção', e);
        }
        try {
            await enviar();
        } catch (e) {
            if (!deuErro) registrarErro('envio', e);
            deuErro = true;
        }
        if (!deuErro) { estado.ultimoErro = null; estado.senhaDiferente = false; }
        estado.sincronizando = false;
        return status();
    }

    let timerLeitura = null;
    function iniciar() {
        setTimeout(() => sincronizarAgora(), 3000);
        timerLeitura = setInterval(() => {
            if (!pasta() || estado.sincronizando) return;
            estado.sincronizando = true;
            receber()
                .then(() => { estado.ultimoErro = null; estado.senhaDiferente = false; })
                .catch((e) => registrarErro('recepção', e))
                .finally(() => { estado.sincronizando = false; });
        }, INTERVALO_LEITURA_MS);
    }

    function parar() {
        clearInterval(timerLeitura);
        clearTimeout(timerEnvio);
        clearTimeout(timerEnvioSemPressa);
    }

    /** Envia na hora (ao fechar o programa). */
    async function enviarAoFechar() {
        clearTimeout(timerEnvio);
        if (pasta()) {
            try { await enviar(); } catch (e) { registrarErro('envio', e); }
        }
    }

    // ---------------- histórico do paciente ----------------
    /**
     * Registra um acontecimento (ex.: prontuário aberto, evolução excluída).
     * Data/hora e computador são carimbados aqui, não pela tela.
     * Fica numa lista própria, sincronizada como as outras: nada dos dados
     * dos pacientes é alterado.
     */
    function registrarEvento(evento) {
        const { valor } = lerChave(CHAVE_HISTORICO);
        const lista = Array.isArray(valor) ? valor : [];
        lista.push({
            ...evento,
            quando: new Date().toISOString(),
            dispositivo: idDispositivo,
            computador: nomeDispositivo,
        });
        while (lista.length > LIMITE_EVENTOS_HISTORICO) lista.shift();
        esquecerTela('historico');
        gravar('historico', CHAVE_HISTORICO, JSON.stringify(lista), { envioSemPressa: true });
    }

    /**
     * Tudo o que se sabe sobre um paciente/casal, para a tela de Histórico:
     *  - os carimbos de tempo da sincronização (quando cada parte foi
     *    criada/alterada e em qual computador) e o que foi apagado;
     *  - os acontecimentos registrados por registrarEvento;
     *  - o nome de cada computador.
     * Só leitura: não grava nada.
     */
    function historicoDoRegistro(tipo, id) {
        const chave = tipo === 'casal' ? 'casais' : 'pacientes';
        const { valor, meta } = lerChave(chave);
        const registro = (Array.isArray(valor) ? valor : []).find((r) => r && String(r.id) === String(id));
        if (!registro) return { naoEncontrado: true };

        const base = `${chave}/@${registro._sid || ''}`;
        const m = meta || M.metaVazio();
        const pertence = (k) => k === base || k.startsWith(`${base}/`) || k.startsWith(`${base}#`);
        const t = {};
        const x = {};
        Object.entries(m.t || {}).forEach(([k, v]) => { if (pertence(k)) t[k] = v; });
        Object.entries(m.x || {}).forEach(([k, v]) => { if (pertence(k)) x[k] = v; });

        const tipoEvento = tipo === 'casal' ? 'casal' : 'paciente';
        const eventos = (lerChave(CHAVE_HISTORICO).valor || [])
            .filter((e) => e && e.tipo === tipoEvento && String(e.id) === String(id));

        const dispositivos = { [idDispositivo]: nomeDispositivo };
        Object.entries(config.ler('pares', {})).forEach(([idPar, p]) => {
            if (p && p.nome) dispositivos[idPar] = p.nome;
        });
        eventos.forEach((e) => {
            if (e.dispositivo && e.computador && !dispositivos[e.dispositivo]) dispositivos[e.dispositivo] = e.computador;
        });

        return { registro, base, t, x, eventos, dispositivos, esteComputador: idDispositivo };
    }

    function status() {
        const pares = config.ler('pares', {});
        return {
            ativa: !!pasta(),
            pasta: pasta(),
            pastaSugerida: pastaSugerida(),
            esteComputador: nomeDispositivo,
            ultimoEnvio: estado.ultimoEnvio,
            ultimaRecepcao: estado.ultimaRecepcao,
            ultimoErro: estado.ultimoErro,
            senhaDiferente: estado.senhaDiferente,
            sincronizando: estado.sincronizando,
            outrosComputadores: Object.values(pares).map((p) => ({
                nome: p.nome,
                atualizadoEm: p.geradoEm,
                versaoApp: p.versaoApp,
            })),
        };
    }

    return {
        ehSincronizada,
        registrarLeitura,
        esquecerTela,
        gravar,
        restaurarChave,
        definirPasta,
        pastaSugerida,
        sincronizarAgora,
        testarSenha,
        testarSenhasConhecidas,
        enviarAoFechar,
        registrarEvento,
        historicoDoRegistro,
        iniciar,
        parar,
        status,
    };
}

module.exports = { criarSincronizacao, detectarGoogleDrive, _interno: { cifrar, decifrar } };
