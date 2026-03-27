const fetch = require('node-fetch');

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Shared helper: call OpenRouter and return the raw text content.
 */
async function callOpenRouter(prompt, maxTokens = 800) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not set in .env');

  const response = await fetch(OPENROUTER_API_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'http://localhost:3000',
      'X-Title': 'Infinite Quizz',
    },
    body: JSON.stringify({
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.95,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`OpenRouter API error ${response.status}: ${err}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty response from OpenRouter');
  return content;
}

/**
 * Generate 12 unique, specific and surprising quiz themes.
 * Returns an array of 12 theme strings.
 */
async function generateThemes() {
  const prompt = `Tu es un créateur de quiz original et cultivé. Génère exactement 12 thèmes de quiz ultra-précis, insolites et pointus.
Les thèmes doivent être très spécifiques, par exemple :
- "La faune abyssale de l'océan Arctique"
- "La littérature russe du XIXe siècle"
- "L'architecture ottomane du XVIe siècle"
- "Les champignons hallucinogènes d'Amazonie"
- "L'histoire du jazz New-Orléans (1900-1930)"
Évite absolument les thèmes génériques comme "Sport", "Cinéma", "Géographie".
Chaque thème doit être unique, précis, et couvrir un domaine différent.

Réponds UNIQUEMENT avec un JSON valide (aucun markdown, aucun texte autour), dans ce format exact :
{
  "themes": [
    "Thème 1",
    "Thème 2",
    "..."
  ]
}

Génère exactement 12 thèmes variés, en français.`;

  const content = await callOpenRouter(prompt, 600);
  const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error('Invalid JSON for themes: ' + jsonStr.substring(0, 200));
  }

  const themes = parsed.themes;
  if (!Array.isArray(themes) || themes.length === 0) {
    throw new Error('No themes returned');
  }

  // Ensure exactly 12
  return themes.slice(0, 12);
}

/**
 * Generate 10 quiz questions of increasing difficulty on a given theme.
 * Returns an array of question objects.
 */
async function generateQuestions(theme) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not set in .env');

  const prompt = `Tu es un générateur de quiz. Génère exactement 10 questions de quiz sur le thème: "${theme}".
Les questions doivent être de plus en plus difficiles (difficulté 1 à 10).
Réponds UNIQUEMENT avec un JSON valide (pas de markdown, pas de texte autour), avec ce format exact:

{
  "questions": [
    {
      "difficulty": 1,
      "question": "Texte de la question ?",
      "choices": ["Choix A", "Choix B", "Choix C", "Choix D"],
      "correct": 0,
      "explanation": "Courte explication de la bonne réponse."
    }
  ]
}

- "correct" est l'index (0-3) du bon choix dans le tableau "choices".
- Les mauvaises réponses doivent être plausibles.
- Langue: français.
- Génère exactement 10 questions, difficulté 1 à 10.`;

  const content = await callOpenRouter(prompt, 3000);

  // Strip possible markdown fences
  const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error('Invalid JSON from OpenRouter: ' + jsonStr.substring(0, 200));
  }

  const questions = parsed.questions;
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('No questions returned');
  }

  return questions;
}

module.exports = { generateQuestions, generateThemes };
