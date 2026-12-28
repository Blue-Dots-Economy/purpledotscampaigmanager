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
  const matches = agents.filter((a) => detectAgentLanguage(a.name) === language);
  const outbound = matches.filter((a) => !isInboundAgent(a.name));
  const pick = (outbound.length ? outbound : matches)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (!pick) {
    return { agent: null, language, why: `No ${language} agent on this Raya account. Choose one yourself.` };
  }
  return { agent: pick, language, why: `${language} — matches ${list(states)}.` };
}
