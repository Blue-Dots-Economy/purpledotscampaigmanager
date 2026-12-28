import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert";
import { detectAgentLanguage, isInboundAgent, languageForStates, suggestAgent } from "./agent-language";

const AGENTS = [
  { agent_id: "1", name: "Hindi-Purple-Dots-Outbound-290720261133" },
  { agent_id: "2", name: "Hindi-Purple-Dots-Inbound-061020261110" },
  { agent_id: "3", name: "Purple Dots Telugu" },
  { agent_id: "4", name: "Purple Dots Telugu Inbound" },
  { agent_id: "5", name: "Purple Dots Assamese" },
];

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

test("picks the outbound agent of the cohort's language", () => {
  const s = suggestAgent(AGENTS, ["Telangana"]);
  strictEqual(s.agent?.agent_id, "3");
  strictEqual(s.language, "Telugu");
  strictEqual(s.why, "Telugu — matches Telangana.");
});

test("prefers outbound over the inbound half of a pair", () => {
  const s = suggestAgent([AGENTS[3]!, AGENTS[2]!], ["Telangana"]);
  strictEqual(s.agent?.name, "Purple Dots Telugu");
});

test("falls back to an inbound agent only when it is the only one", () => {
  const s = suggestAgent([AGENTS[3]!], ["Telangana"]);
  strictEqual(s.agent?.agent_id, "4");
});

test("no state filter suggests nothing and says so", () => {
  const s = suggestAgent(AGENTS, []);
  strictEqual(s.agent, null);
  strictEqual(s.why, "Filter the cohort by state and an agent is chosen for you.");
});

test("a mixed-language cohort suggests nothing and names both", () => {
  const s = suggestAgent(AGENTS, ["Uttar Pradesh", "Telangana"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "This cohort spans Hindi and Telugu. Choose one agent yourself.");
});

test("a language with no agent on the account says which language is missing", () => {
  const s = suggestAgent(AGENTS, ["Karnataka"]);
  strictEqual(s.agent, null);
  strictEqual(s.language, "Kannada");
  strictEqual(s.why, "No Kannada agent on this Raya account. Choose one yourself.");
});

test("an empty agent list never crashes and never guesses", () => {
  const s = suggestAgent([], ["Uttar Pradesh"]);
  strictEqual(s.agent, null);
  strictEqual(s.why, "No Hindi agent on this Raya account. Choose one yourself.");
});

test("three states of one language read naturally", () => {
  const s = suggestAgent(AGENTS, ["Uttar Pradesh", "Bihar", "Madhya Pradesh"]);
  strictEqual(s.agent?.agent_id, "1");
  strictEqual(s.why, "Hindi — matches Uttar Pradesh, Bihar and Madhya Pradesh.");
});
