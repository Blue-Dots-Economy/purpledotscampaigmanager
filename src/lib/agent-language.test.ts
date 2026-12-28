import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import {
  CAMPAIGN_AGENT_BY_LANGUAGE,
  detectAgentLanguage,
  isInboundAgent,
  isTestAgent,
  languageForStates,
  suggestAgent,
} from "./agent-language";

test("reads the language out of an agent name", () => {
  strictEqual(detectAgentLanguage("Purple Dots Telugu Inbound"), "Telugu");
  strictEqual(detectAgentLanguage("Hindi-Purple-Dots-Outbound-290720261133"), "Hindi");
  strictEqual(detectAgentLanguage("Purple-dots-with-APIs-V2-Latest"), null);
});

test("tells an inbound agent from an outbound one", () => {
  strictEqual(isInboundAgent("Purple Dots Telugu Inbound"), true);
  strictEqual(isInboundAgent("Purple Dots Telugu"), false);
  // "Outbound" contains "bound" but not the word "inbound".
  strictEqual(isInboundAgent("Hindi-Purple-Dots-Outbound-290720261133"), false);
});

test("two states of one language resolve to that language", () => {
  const r = languageForStates(["Telangana", "Andhra Pradesh"]);
  strictEqual(r.language, "Telugu");
  deepStrictEqual(r.unknownStates, []);
});

test("states of different languages resolve to none", () => {
  const r = languageForStates(["Uttar Pradesh", "Telangana"]);
  strictEqual(r.language, null);
  deepStrictEqual(r.languages, ["Hindi", "Telugu"]);
});

test("an unmapped state never resolves, even beside a mapped one", () => {
  const r = languageForStates(["Uttar Pradesh", "West Bengal"]);
  strictEqual(r.language, null);
  deepStrictEqual(r.unknownStates, ["West Bengal"]);
});

/**
 * Real ids and names from the live ALIMCO account, read on 28 Dec 2026. The two "Disability
 * Support" bots and the TEST copy are included on purpose: name-ranking used to choose them.
 */
const HINDI = { agent_id: "7ecc138a-8f9d-40e8-b35c-e7b6971dbd01", name: "Hindi-Purple-Dots-Outbound-290720261133" };
const ASSAMESE = { agent_id: "be342a77-3e9d-41fe-b2b1-74fec60f9b5a", name: "Purple Dots Assamese Outbound" };
const TELUGU = { agent_id: "fa365d04-7ed2-4233-82f1-bec9c04abc09", name: "Purple Dots Telugu Outbound-241020260101" };
const LIVE = [
  HINDI,
  ASSAMESE,
  TELUGU,
  { agent_id: "a1567240-0000-0000-0000-000000000000", name: "Hindi-Purple-Dots-Inbound-061020261110" },
  { agent_id: "380a8ff4-0000-0000-0000-000000000000", name: "Purple Dots Assamese Inbound" },
  { agent_id: "5c2076a7-edfa-4892-a353-730e39b7ecf2", name: "TEST Jonaki Purple Dots Assamese Outbound (voice test)" },
  { agent_id: "a0a6cda1-0000-0000-0000-000000000000", name: "Disability Support (Hindi) - Needs Assessment & Support Centre Connect" },
  { agent_id: "c52ff8a5-0000-0000-0000-000000000000", name: "Disability Support (Assamese) - Needs Assessment & Support Centre Connect" },
];

test("marks a scratch build from its name", () => {
  strictEqual(isTestAgent("Kannada Tester - Purple Dots"), true);
  strictEqual(isTestAgent("TEST BASE Purple Dots ALIMCO Hindi Inbound"), true);
  strictEqual(isTestAgent("[Revised Test]Hindi-Purple-Dots-Inbound-061020261110"), true);
  strictEqual(isTestAgent("Purple Dots Assamese Outbound Minified"), true);
  strictEqual(isTestAgent("Purple Dots Kannada Outbound 221020260256"), false);
  // "Latest" ends in "test" but is not the word; a substring match would have skipped a real bot.
  strictEqual(isTestAgent("Purple-dots-with-APIs-V2-Latest"), false);
});

test("every mapped language names exactly one campaign bot", () => {
  deepStrictEqual(Object.keys(CAMPAIGN_AGENT_BY_LANGUAGE).sort(), ["Assamese", "Hindi", "Kannada", "Marathi", "Odia", "Telugu"]);
  const ids = Object.values(CAMPAIGN_AGENT_BY_LANGUAGE);
  strictEqual(new Set(ids).size, ids.length, "two languages must never share one bot");
});

test("picks the recorded campaign bot for the cohort's language", () => {
  const s = suggestAgent(LIVE, ["Telangana"]);
  strictEqual(s.agent?.agent_id, TELUGU.agent_id);
  strictEqual(s.why, "Telugu — matches Telangana.");
});

test("picks the Hindi master, not the similarly-named Disability Support bot", () => {
  // Alphabetically "Disability Support (Hindi)" sorts first, which is what the old name-ranking
  // chose for every Hindi cohort. Aryan confirmed 7ecc138a is the master on 28 Dec.
  const s = suggestAgent(LIVE, ["Uttar Pradesh"]);
  strictEqual(s.agent?.agent_id, HINDI.agent_id);
});

test("picks the live Assamese bot, not the test copy or the Disability Support one", () => {
  const s = suggestAgent(LIVE, ["Assam"]);
  strictEqual(s.agent?.agent_id, ASSAMESE.agent_id);
});

test("never suggests an inbound bot, even when it is the only one for the language", () => {
  const inboundOnly = LIVE.filter((a) => isInboundAgent(a.name));
  const s = suggestAgent(inboundOnly, ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "The Hindi campaign bot is not on this Raya account. Choose one yourself.");
});

test("a campaign bot missing from the account suggests nothing", () => {
  const s = suggestAgent([TELUGU], ["Karnataka"]);
  strictEqual(s.agent, null);
  strictEqual(s.language, "Kannada");
  strictEqual(s.why, "The Kannada campaign bot is not on this Raya account. Choose one yourself.");
});

test("an empty agent list never crashes and never guesses", () => {
  const s = suggestAgent([], ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "The Hindi campaign bot is not on this Raya account. Choose one yourself.");
});

test("a bot renamed into a test build is refused even though its id still matches", () => {
  const renamed = [{ agent_id: HINDI.agent_id, name: "TEST Hindi-Purple-Dots-Outbound" }];
  const s = suggestAgent(renamed, ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "The Hindi campaign bot now reads as a test or inbound build. Choose one yourself.");
});

test("no state filter suggests nothing and says so", () => {
  const s = suggestAgent(LIVE, []);
  strictEqual(s.agent, null);
  strictEqual(s.why, "Filter the cohort by state and an agent is chosen for you.");
});

test("a mixed-language cohort suggests nothing and names both", () => {
  const s = suggestAgent(LIVE, ["Uttar Pradesh", "Telangana"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "This cohort spans Hindi and Telugu. Choose one agent yourself.");
});

test("three states of one language read naturally", () => {
  const s = suggestAgent(LIVE, ["Uttar Pradesh", "Bihar", "Madhya Pradesh"]);
  strictEqual(s.agent?.agent_id, HINDI.agent_id);
  strictEqual(s.why, "Hindi — matches Uttar Pradesh, Bihar and Madhya Pradesh.");
});
