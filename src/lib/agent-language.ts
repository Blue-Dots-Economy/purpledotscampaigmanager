/**
 * Choosing a Raya agent from the cohort's states.
 *
 * ALIMCO asked for this in the 8 Dec ecosystem session (01:01:03 → 01:04:02): "how do you know
 * which agent", and they suggested picking the cohort first and having the agent auto-selected.
 *
 * Language is read from the agent's NAME, not from a database column, because the launch wizard
 * lists agents live from the Raya account (see launch.tsx) and falls back to `program_agents`
 * only when that call fails. A column on `program_agents` would almost never be read.
 *
 * Nothing is guessed. A cohort that spans two languages, or names a state we have no bot for,
 * returns no suggestion and says why, so the full list stays the answer.
 */

export interface AgentLike { agent_id: string; name: string }

/** States as `get_cohort_options` spells them, to the language its bots speak. */
export const STATE_LANGUAGE: Readonly<Record<string, string>> = {
  "Andhra Pradesh": "Telugu",
  "Assam": "Assamese",
  "Bihar": "Hindi",
  "Chandigarh": "Hindi",
  "Chhattisgarh": "Hindi",
  "Delhi": "Hindi",
  "Haryana": "Hindi",
  "Himachal Pradesh": "Hindi",
  "Jharkhand": "Hindi",
  "Karnataka": "Kannada",
  "Madhya Pradesh": "Hindi",
  "Maharashtra": "Marathi",
  "Odisha": "Odia",
  "Rajasthan": "Hindi",
  "Telangana": "Telugu",
  "Uttar Pradesh": "Hindi",
  "Uttarakhand": "Hindi",
};

const LANGUAGES = ["Assamese", "Hindi", "Kannada", "Marathi", "Odia", "Telugu"] as const;

/** The language named in an agent's name, or null. Longest match wins so "Odia" never shadows another. */
export function detectAgentLanguage(name: string): string | null {
  const haystack = ` ${name.toLowerCase()} `;
  let found: string | null = null;
  for (const language of LANGUAGES) {
    const needle = language.toLowerCase();
    if (!haystack.includes(needle)) continue;
    if (!found || language.length > found.length) found = language;
  }
  return found;
}

/** A launch places outbound calls, so an agent whose name says "inbound" is the wrong half of a pair. */
export function isInboundAgent(name: string): boolean {
  return /\binbound\b/i.test(name);
}

/**
 * Markers that say an agent is a scratch build, not the bot a campaign should dial with.
 *
 * On 28 Dec 2026 the live ALIMCO account held 30 agents, 11 of them named TEST / Tester /
 * Testing / SLIM / Minified. With no filter, suggestAgent picked a "… Tester - Purple Dots"
 * for Assam, Karnataka, Maharashtra AND Odisha — four of six states would have auto-dialled a
 * test bot at real people. ALIMCO named exactly this risk in the 8 Dec session ("risk of
 * running the wrong or an old bot"), so the suggestion must never reach for one.
 *
 * This reads the NAME, like the language does, because Raya exposes no production flag. A bot
 * that is genuinely for campaigns but carries one of these words in its name will be skipped:
 * that costs one manual selection, where the reverse costs a real call.
 */
const TEST_MARKERS = /\b(test|tests|tester|testers|testing|slim|minified)\b/i;

/** True when the agent's name marks it as a test or scratch build. See TEST_MARKERS. */
export function isTestAgent(name: string): boolean {
  return TEST_MARKERS.test(name);
}

/**
 * The outbound bot a campaign dials, per language, by Raya agent id.
 *
 * Given by Aryan on 28 Dec 2026 for the ALIMCO account; every id below was then resolved
 * against the live list of 30 agents the same day, so none of these are guesses.
 *
 * "Master" in his note means PROMPT LINEAGE, not what a launch dials. Prompt changes are
 * authored on the Hindi master and copied out to each language bot, never back. A campaign in
 * Assam still dials the Assamese bot, because the call has to be in Assamese.
 *
 * Deliberately absent, and so never auto-selected:
 *  - the inbound halves (Hindi a1567240, Assamese 380a8ff4) — a launch dials out
 *  - 5c2076a7 "TEST Jonaki ..." — the Assamese test copy
 *  - both "Disability Support (...)" bots — not part of the live Purple Dots family, and these
 *    are exactly what name-ranking used to pick for Hindi and Assamese
 *  - the EkStep [LATEST] Hindi fix-trial bots (789d2df0, 92b075bd) — not on this account
 *
 * A language absent here suggests nothing rather than falling back to a name match. A bot new
 * enough to be missing from this map should be chosen by a person once before it dials anyone.
 */
export const CAMPAIGN_AGENT_BY_LANGUAGE: Readonly<Record<string, string>> = {
  Assamese: "be342a77-3e9d-41fe-b2b1-74fec60f9b5a",
  Hindi: "7ecc138a-8f9d-40e8-b35c-e7b6971dbd01",
  Kannada: "1e5274b7-ba11-4df1-ba34-32755f67266b",
  Marathi: "8927ac22-c00c-4648-ba6b-dcd0813375cd",
  Odia: "aaa59c23-8acd-49d1-951a-cdf42cb8ac07",
  Telugu: "fa365d04-7ed2-4233-82f1-bec9c04abc09",
};

export interface LanguageResolution {
  language: string | null;
  /** States selected that STATE_LANGUAGE has no entry for. */
  unknownStates: string[];
  /** Every language the selection implies, when it is more than one. */
  languages: string[];
}

/** The single language a set of states implies, or null with the reason visible in the other fields. */
export function languageForStates(states: readonly string[]): LanguageResolution {
  const unknownStates: string[] = [];
  const languages = new Set<string>();
  for (const state of states) {
    const language = STATE_LANGUAGE[state.trim()];
    if (language) languages.add(language);
    else unknownStates.push(state);
  }
  const list = [...languages].sort();
  return {
    language: list.length === 1 && unknownStates.length === 0 ? list[0]! : null,
    unknownStates,
    languages: list,
  };
}

export interface AgentSuggestion {
  agent: AgentLike | null;
  language: string | null;
  /** One sentence for the screen. Always set, whether or not an agent was found. */
  why: string;
}

const list = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/**
 * The agent to pre-select for a cohort, or null and the reason.
 * `states` is the cohort's state filter; an empty filter means "every state", which cannot imply a language.
 */
export function suggestAgent(agents: readonly AgentLike[], states: readonly string[]): AgentSuggestion {
  if (!states.length) {
    return { agent: null, language: null, why: "Filter the cohort by state and an agent is chosen for you." };
  }
  const { language, unknownStates, languages } = languageForStates(states);
  if (unknownStates.length) {
    return { agent: null, language: null, why: `No agent is mapped to ${list(unknownStates)}. Choose one yourself.` };
  }
  if (!language) {
    return { agent: null, language: null, why: `This cohort spans ${list(languages)}. Choose one agent yourself.` };
  }
  const wanted = CAMPAIGN_AGENT_BY_LANGUAGE[language];
  if (!wanted) {
    return { agent: null, language, why: `No campaign bot is recorded for ${language}. Choose one yourself.` };
  }
  const pick = agents.find((a) => a.agent_id === wanted);
  if (!pick) {
    return { agent: null, language, why: `The ${language} campaign bot is not on this Raya account. Choose one yourself.` };
  }
  // Belt and braces: the map holds ids, so a bot renamed into a test build would still be found
  // by id. Dialling real people is not the place to trust one source.
  if (isInboundAgent(pick.name) || isTestAgent(pick.name)) {
    return { agent: null, language, why: `The ${language} campaign bot now reads as a test or inbound build. Choose one yourself.` };
  }
  return { agent: pick, language, why: `${language} — matches ${list(states)}.` };
}
