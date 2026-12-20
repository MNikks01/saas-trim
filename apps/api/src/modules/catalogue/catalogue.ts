export const CATEGORIES = {
  suite: "Office suite",
  chat: "Team chat",
  meetings: "Video meetings",
  docs: "Docs and wiki",
  storage: "File storage",
  projects: "Project management",
  design: "Design",
  whiteboard: "Whiteboards",
  crm: "CRM",
  helpdesk: "Customer support",
  email: "Email marketing",
  forms: "Forms and surveys",
  esign: "E-signature",
  scheduling: "Meeting scheduling",
  passwords: "Password manager",
  hr: "HR and payroll",
  accounting: "Accounting",
  assistant: "AI assistant",
  code: "Code hosting",
  monitoring: "Monitoring",
  automation: "Automation",
  writing: "Writing help",
} as const;
export type Category = keyof typeof CATEGORIES;

export interface Tool {
  id: string;
  name: string;
  category: Category;
  /** How invoices, card statements and seat exports name it. Lowercase, matched as whole words. */
  aliases: string[];
  /** Needs that a suite already covers, so paying for a separate tool is worth a question. */
  includes?: Category[];
}

const tool = (id: string, name: string, category: Category, aliases: string[] = [], includes?: Category[]): Tool => ({
  id,
  name,
  category,
  // "PO Box" and "linear" are ordinary words, so those two need more than their name.
  aliases: [...(name === "Box" || name === "Linear" ? [] : [name.toLowerCase()]), ...aliases],
  ...(includes ? { includes } : {}),
});

/** Kept in code on purpose: a change to it is reviewed and tested like any other rule. */
export const CATALOGUE: Tool[] = [
  tool(
    "google-workspace",
    "Google Workspace",
    "suite",
    ["google gsuite", "google *workspace", "g suite"],
    ["meetings", "storage", "chat", "forms"],
  ),
  tool("microsoft-365", "Microsoft 365", "suite", ["office 365", "microsoft*365", "msft office"], ["meetings", "storage", "chat", "forms"]),
  tool("zoho-one", "Zoho One", "crm", ["zohoone"], ["projects", "helpdesk", "email", "forms", "esign", "hr", "accounting"]),
  tool("slack", "Slack", "chat", ["slack technologies", "slack.com"]),
  tool("zoho-cliq", "Zoho Cliq", "chat"),
  tool("zoom", "Zoom", "meetings", ["zoom video communications", "zoom.us", "zoom workplace"]),
  tool("webex", "Webex", "meetings", ["cisco webex"]),
  tool("notion", "Notion", "docs", ["notion labs"]),
  tool("confluence", "Confluence", "docs", ["atlassian confluence"]),
  tool("coda", "Coda", "docs", ["coda.io"]),
  tool("dropbox", "Dropbox", "storage", ["dropbox international"]),
  tool("box", "Box", "storage", ["box.com", "box, inc", "box inc"]),
  tool("asana", "Asana", "projects", ["asana.com"]),
  tool("jira", "Jira", "projects", ["atlassian jira"]),
  tool("trello", "Trello", "projects", ["trello.com"]),
  tool("clickup", "ClickUp", "projects", ["clickup.com", "mango technologies"]),
  tool("monday", "monday.com", "projects"),
  tool("linear", "Linear", "projects", ["linear orbit", "linear.app"]),
  tool("basecamp", "Basecamp", "projects", ["37signals"]),
  tool("figma", "Figma", "design", ["figma.com"]),
  tool("canva", "Canva", "design", ["canva.com"]),
  tool("adobe-cc", "Adobe Creative Cloud", "design", ["adobe creative", "adobe systems", "adobe *creative"]),
  tool("miro", "Miro", "whiteboard", ["miro.com", "realtimeboard"]),
  tool("lucid", "Lucid", "whiteboard", ["lucidchart", "lucid software"]),
  tool("salesforce", "Salesforce", "crm", ["salesforce.com", "sfdc"]),
  tool("hubspot", "HubSpot", "crm", ["hubspot.com", "hubspot india"]),
  tool("pipedrive", "Pipedrive", "crm"),
  tool("zoho-crm", "Zoho CRM", "crm"),
  tool("leadsquared", "LeadSquared", "crm", ["marketxpander"]),
  tool("freshsales", "Freshsales", "crm"),
  tool("freshdesk", "Freshdesk", "helpdesk"),
  tool("zendesk", "Zendesk", "helpdesk"),
  tool("intercom", "Intercom", "helpdesk", ["intercom.io"]),
  tool("zoho-desk", "Zoho Desk", "helpdesk"),
  tool("mailchimp", "Mailchimp", "email", ["intuit mailchimp", "rocket science group"]),
  tool("brevo", "Brevo", "email", ["sendinblue"]),
  tool("zoho-campaigns", "Zoho Campaigns", "email"),
  tool("typeform", "Typeform", "forms"),
  tool("surveymonkey", "SurveyMonkey", "forms", ["momentive"]),
  tool("docusign", "Docusign", "esign"),
  tool("zoho-sign", "Zoho Sign", "esign"),
  tool("leegality", "Leegality", "esign"),
  tool("calendly", "Calendly", "scheduling"),
  tool("1password", "1Password", "passwords", ["agilebits"]),
  tool("lastpass", "LastPass", "passwords"),
  tool("bitwarden", "Bitwarden", "passwords"),
  tool("keka", "Keka", "hr", ["keka technologies"]),
  tool("greythr", "greytHR", "hr", ["greytip"]),
  tool("zoho-people", "Zoho People", "hr"),
  tool("zoho-books", "Zoho Books", "accounting"),
  tool("tally", "TallyPrime", "accounting", ["tally solutions"]),
  tool("quickbooks", "QuickBooks", "accounting", ["intuit quickbooks"]),
  tool("chatgpt", "ChatGPT", "assistant", ["openai", "chatgpt subscription"]),
  tool("claude", "Claude", "assistant", ["anthropic", "claude.ai"]),
  tool("copilot", "Microsoft Copilot", "assistant", ["copilot for microsoft 365"]),
  tool("github", "GitHub", "code", ["github.com"]),
  tool("gitlab", "GitLab", "code"),
  tool("datadog", "Datadog", "monitoring"),
  tool("new-relic", "New Relic", "monitoring"),
  tool("sentry", "Sentry", "monitoring", ["functional software"]),
  tool("zapier", "Zapier", "automation"),
  tool("make", "Make.com", "automation", ["celonis make", "integromat"]),
  tool("grammarly", "Grammarly", "writing"),
];

const byId = new Map(CATALOGUE.map((t) => [t.id, t]));
export const toolById = (id: string | null): Tool | undefined => (id === null ? undefined : byId.get(id));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
// Longest first, so "Zoho Desk" is never read as something shorter at the same place.
const all = CATALOGUE.flatMap((t) => t.aliases.map((alias) => ({ alias, id: t.id }))).sort((a, b) => b.alias.length - a.alias.length);
const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.map((a) => escape(a.alias)).join("|")})(?![\\p{L}\\p{N}])`, "iu");
const idOf = new Map(all.map((a) => [a.alias, a.id]));

/** The tool named first in a text: on an invoice that is the letterhead, before "Pay with" links and footers. */
export function findTool(text: string): Tool | undefined {
  const match = pattern.exec(text)?.[0];
  return match === undefined ? undefined : toolById(idOf.get(match.toLowerCase().replace(/\s+/g, " ")) ?? null);
}

/** For a cell that holds only a tool's name. */
export const toolNamed = (name: string): Tool | undefined =>
  CATALOGUE.find((t) => t.name.toLowerCase() === name.trim().toLowerCase()) ?? findTool(name.slice(0, 200));
