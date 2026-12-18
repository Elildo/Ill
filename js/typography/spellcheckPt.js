// Portuguese (pt-BR) spellchecker with curated vocabulary, suffix heuristics & Levenshtein suggestions

const PT_BASE_WORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das',
  'em', 'no', 'na', 'nos', 'nas', 'por', 'pelo', 'pela', 'pelos', 'pelas', 'para', 'pra',
  'com', 'sem', 'sob', 'sobre', 'entre', 'até', 'após', 'desde', 'contra', 'perante',
  'e', 'ou', 'mas', 'porém', 'contudo', 'todavia', 'entretanto', 'porque', 'pois', 'que',
  'se', 'como', 'quando', 'onde', 'quem', 'qual', 'quais', 'quanto', 'quanta', 'cujo',
  'eu', 'tu', 'ele', 'ela', 'nós', 'vós', 'eles', 'elas', 'me', 'te', 'lhe', 'nos',
  'meu', 'minha', 'meus', 'minhas', 'seu', 'sua', 'seus', 'suas', 'nosso', 'nossa',
  'este', 'esta', 'estes', 'estas', 'esse', 'essa', 'esses', 'essas', 'aquele', 'aquela',
  'isto', 'isso', 'aquilo', 'muito', 'muita', 'muitos', 'muitas', 'pouco', 'pouca',
  'mais', 'menos', 'bem', 'mal', 'já', 'ainda', 'sempre', 'nunca', 'jamais', 'agora',
  'hoje', 'ontem', 'amanhã', 'aqui', 'ali', 'lá', 'cá', 'sim', 'não', 'talvez', 'só',
  'cada', 'todo', 'toda', 'todos', 'todas', 'outro', 'outra', 'outros', 'outras', 'mesmo',
  'design', 'gráfico', 'gráfica', 'gráficos', 'gráficas', 'vetorial', 'vetor', 'vetores',
  'ilustração', 'ilustrações', 'ilustrar', 'tipografia', 'tipográfico', 'tipográfica',
  'estúdio', 'atelier', 'arte', 'artes', 'artista', 'criação', 'criativo', 'criativa',
  'projeto', 'projetos', 'documento', 'documentos', 'prancheta', 'pranchetas', 'camada',
  'camadas', 'objeto', 'objetos', 'forma', 'formas', 'caminho', 'caminhos', 'vértice',
  'vértices', 'curva', 'curvas', 'linha', 'linhas', 'ponto', 'pontos', 'texto', 'textos',
  'título', 'títulos', 'subtítulo', 'parágrafo', 'caractere', 'caracteres', 'fonte',
  'fontes', 'cor', 'cores', 'gradiente', 'gradientes', 'sombra', 'sombras', 'contorno',
  'preenchimento', 'opacidade', 'estilo', 'estilos', 'modelo', 'modelos', 'imagem',
  'imagens', 'vídeo', 'vídeos', 'exportar', 'exportação', 'importar', 'importação',
  'salvar', 'abrir', 'novo', 'nova', 'novos', 'novas', 'editar', 'edição', 'aplicar',
  'cancelar', 'excluir', 'duplicar', 'agrupar', 'desagrupar', 'alinhar', 'alinhamento',
  'distribuir', 'escala', 'escalar', 'rotacionar', 'rotação', 'espelhar', 'posição',
  'largura', 'altura', 'tamanho', 'espessura', 'raio', 'suavizar', 'simplificar',
  'refinar', 'precisão', 'grade', 'guia', 'guias', 'régua', 'réguas', 'zoom',
  'histórico', 'desfazer', 'refazer', 'símbolo', 'símbolos', 'máscara', 'máscaras',
  'coleção', 'outono', 'inverno', 'verão', 'primavera', 'exposição', 'são', 'paulo',
  'brasil', 'português', 'identidade', 'visual', 'sistema', 'modular', 'proporção',
  'diretrizes', 'construção', 'aplicada', 'explorar', 'horizonte', 'minimalista',
  'geométrica', 'geométrico', 'cartaz', 'logotipo', 'publicação', 'apresentação',
  'marca', 'marcas', 'editorial', 'revista', 'livro', 'página', 'páginas', 'capa',
  'conteúdo', 'informação', 'dados', 'tecnologia', 'inovação', 'qualidade', 'trabalho',
  'equipe', 'cliente', 'clientes', 'produto', 'produtos', 'serviço', 'serviços',
  'empresa', 'negócio', 'mercado', 'futuro', 'mundo', 'tempo', 'dia', 'dias', 'ano',
  'anos', 'vida', 'modo', 'maneira', 'parte', 'exemplo', 'casos',
  'ser', 'estar', 'ter', 'haver', 'fazer', 'poder', 'dizer', 'ir', 'ver', 'dar',
  'saber', 'querer', 'ficar', 'dever', 'passar', 'vir', 'chegar', 'falar', 'deixar',
  'encontrar', 'levar', 'começar', 'parecer', 'continuar', 'criar', 'usar', 'utilizar',
  'permitir', 'oferecer', 'manter', 'gerar', 'produzir', 'selecionar', 'mover', 'alterar',
  'grande', 'pequeno', 'pequena', 'bom', 'boa', 'melhor', 'maior', 'menor', 'primeiro',
  'primeira', 'segundo', 'segunda', 'último', 'última', 'próximo', 'próxima', 'certo',
  'certa', 'claro', 'clara', 'escuro', 'escura', 'simples', 'completo', 'completa',
  'profissional', 'moderno', 'moderna', 'real', 'virtual', 'digital', 'local', 'global',
  'público', 'pública', 'privado', 'privada', 'especial', 'principal', 'central',
  'esquerda', 'direita', 'topo', 'base', 'centro', 'frente', 'trás', 'cima', 'baixo',
  'número', 'números', 'letra', 'letras', 'palavra', 'palavras', 'frase', 'frases',
  'illustra', 'studio', 'retângulo', 'elipse', 'círculo',
  'polígono', 'caneta', 'lápis', 'seleção', 'laço', 'arco', 'união', 'subtração',
  'interseção', 'diferença', 'simetria', 'horizontal', 'vertical', 'diagonal',
  'transparente', 'sólido', 'padrão', 'padrões', 'listras', 'xadrez', 'brilho',
  'interno', 'externo', 'projetada', 'longa', 'olá', 'bem-vindo', 'obrigado',
]);

const PT_SUFFIXES = [
  'mente', 'ções', 'ção', 'sões', 'são', 'dade', 'dades', 'mento', 'mentos',
  'ando', 'endo', 'indo', 'ado', 'ada', 'ados', 'adas', 'ido', 'ida', 'idos', 'idas',
  'ar', 'er', 'ir', 'ou', 'am', 'em', 'es', 'is', 'os', 'as', 'eira', 'eiro',
  'ista', 'istas', 'ável', 'ível', 'oso', 'osa', 'osos', 'osas',
];

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function isPortugueseWordValid(rawWord, ignored) {
  const clean = rawWord.toLowerCase().trim();
  if (!clean || clean.length <= 1) return true;
  if (/^\d+([.,]\d+)?$/.test(clean)) return true;
  if (ignored.has(clean)) return true;
  if (PT_BASE_WORDS.has(clean)) return true;
  if (clean.endsWith('s') && PT_BASE_WORDS.has(clean.slice(0, -1))) return true;
  if (/^[a-záàâãéêíóôõúüç-]+$/i.test(clean) && clean.length >= 5) {
    for (const suf of PT_SUFFIXES) {
      if (clean.endsWith(suf) && clean.length - suf.length >= 2) {
        return true;
      }
    }
  }
  return false;
}

export function suggestPortugueseWords(word, max = 4) {
  const target = word.toLowerCase();
  const scored = [];
  PT_BASE_WORDS.forEach((dictWord) => {
    if (Math.abs(dictWord.length - target.length) > 3) return;
    const d = levenshtein(target, dictWord);
    if (d <= 2 || (target.length > 6 && d <= 3)) {
      scored.push({ w: dictWord, d });
    }
  });
  scored.sort((a, b) => a.d - b.d || a.w.localeCompare(b.w));
  return scored.slice(0, max).map((s) => s.w);
}

export function checkPortugueseSpelling(text, ignoredWords = []) {
  const ignored = new Set(ignoredWords.map((w) => w.toLowerCase()));
  const issues = [];
  const regex = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:-[A-Za-zÀ-ÖØ-öø-ÿ]+)*/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const word = match[0];
    if (word.length <= 4 && word === word.toUpperCase()) continue;
    if (!isPortugueseWordValid(word, ignored)) {
      issues.push({
        word,
        start: match.index,
        end: match.index + word.length,
        suggestions: suggestPortugueseWords(word),
      });
    }
  }
  return issues;
}
