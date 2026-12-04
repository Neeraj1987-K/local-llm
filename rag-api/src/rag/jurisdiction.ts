export type Jurisdiction = "central" | "state" | "unknown";

export type JurisdictionFilter =
  | { kind: "all" }
  | { kind: "central" }
  | { kind: "state"; states: string[] };

export type JurisdictionContext =
  | { kind: "none" }
  | { kind: "single"; states: string[] }
  | { kind: "ambiguous"; states: string[] };

export type JurisdictionMetadata = {
  jurisdiction: Jurisdiction;
  states: string[];
  gstCodes: string[];
  forms: string[];
  sections: string[];
};

export const GST_STATE_CODES: Record<string, string[]> = {
  "01": ["Jammu and Kashmir"], "02": ["Himachal Pradesh"], "03": ["Punjab"],
  "04": ["Chandigarh"], "05": ["Uttarakhand"], "06": ["Haryana"],
  "07": ["Delhi"], "08": ["Rajasthan"], "09": ["Uttar Pradesh"],
  "10": ["Bihar"], "11": ["Sikkim"], "12": ["Arunachal Pradesh"],
  "13": ["Nagaland"], "14": ["Manipur"], "15": ["Mizoram"],
  "16": ["Tripura"], "17": ["Meghalaya"], "18": ["Assam"],
  "19": ["West Bengal"], "20": ["Jharkhand"], "21": ["Odisha"],
  "22": ["Chhattisgarh"], "23": ["Madhya Pradesh"], "24": ["Gujarat"],
  "26": ["Dadra and Nagar Haveli and Daman and Diu"], "27": ["Maharashtra"],
  "28": ["Andhra Pradesh"], "29": ["Karnataka"], "30": ["Goa"],
  "31": ["Lakshadweep"], "32": ["Kerala"], "33": ["Tamil Nadu"],
  "34": ["Puducherry"], "35": ["Andaman and Nicobar Islands"],
  "36": ["Telangana"], "37": ["Andhra Pradesh"], "38": ["Ladakh"],
};

const STATE_ALIASES: Record<string, string[]> = {
  "Jammu and Kashmir": ["jammu and kashmir", "jammu & kashmir", "j&k"],
  "Himachal Pradesh": ["himachal pradesh", "himachal"],
  "Punjab": ["punjab"], "Chandigarh": ["chandigarh"],
  "Uttarakhand": ["uttarakhand", "uttaranchal"], "Haryana": ["haryana"],
  "Delhi": ["delhi", "nct of delhi", "national capital territory of delhi"],
  "Rajasthan": ["rajasthan"], "Uttar Pradesh": ["uttar pradesh", "up"],
  "Bihar": ["bihar"], "Sikkim": ["sikkim"],
  "Arunachal Pradesh": ["arunachal pradesh"], "Nagaland": ["nagaland"],
  "Manipur": ["manipur"], "Mizoram": ["mizoram"], "Tripura": ["tripura"],
  "Meghalaya": ["meghalaya"], "Assam": ["assam"],
  "West Bengal": ["west bengal", "w b"], "Jharkhand": ["jharkhand"],
  "Odisha": ["odisha", "orissa"], "Chhattisgarh": ["chhattisgarh", "chattisgarh"],
  "Madhya Pradesh": ["madhya pradesh", "mp"], "Gujarat": ["gujarat"],
  "Dadra and Nagar Haveli and Daman and Diu": ["dadra and nagar haveli and daman and diu", "dnhdd", "dadra and nagar haveli", "daman and diu"],
  "Maharashtra": ["maharashtra"], "Andhra Pradesh": ["andhra pradesh", "andhra"],
  "Karnataka": ["karnataka"], "Goa": ["goa"], "Lakshadweep": ["lakshadweep"],
  "Kerala": ["kerala"], "Tamil Nadu": ["tamil nadu", "tamilnadu", "tn"],
  "Puducherry": ["puducherry", "pondicherry"],
  "Andaman and Nicobar Islands": ["andaman and nicobar islands", "andaman & nicobar"],
  "Telangana": ["telangana"], "Ladakh": ["ladakh"],
};

const normalize = (text: string) => text.normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();

function exactAliases(text: string): string[] {
  const haystack = ` ${normalize(text)} `;
  const found = new Set<string>();
  for (const [state, aliases] of Object.entries(STATE_ALIASES)) {
    for (const alias of aliases) {
      const shortAlias = alias.length <= 2;
      if (shortAlias) continue;
      if (haystack.includes(` ${normalize(alias)} `)) found.add(state);
    }
  }
  return [...found].sort();
}

export function extractGstinCodes(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.toUpperCase().matchAll(/\b([0-9]{2})[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][A-Z0-9][A-Z0-9]\b/g)) {
    if (GST_STATE_CODES[match[1]]) found.add(match[1]);
  }
  return [...found].sort();
}

export function statesFromGstinCodes(codes: string[]): string[] {
  return [...new Set(codes.flatMap((code) => GST_STATE_CODES[code] ?? []))].sort();
}

export function extractForms(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.toUpperCase().matchAll(/\b(REG|CMP|GSTR|PCT|ITC|RCM|DRC)[ -]?([0-9]{1,3}[A-Z]?|[A-Z]{1,3})\b/g)) {
    found.add(`${match[1]}-${match[2]}`);
  }
  return [...found].sort();
}

export function extractSections(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/(?:section|sections)\s+([0-9]+[A-Z]*(?:\s*[-–]\s*[0-9]+[A-Z]*)?)/gi)) {
    found.add(match[1].replace(/\s*[-–]\s*/g, "-").toUpperCase());
  }
  return [...found].sort();
}

export function inferJurisdiction(file: string, text: string): JurisdictionMetadata {
  const combined = `${file}\n${text}`;
  const gstCodes = extractGstinCodes(combined);
  const stateCandidates = new Set([...exactAliases(combined), ...statesFromGstinCodes(gstCodes)]);
  const states = [...stateCandidates].sort();
  const forms = extractForms(combined);
  const sections = extractSections(combined);

  const centralMarker = /\b(?:CGST|central GST|central goods and services tax|central act|union territory)\b/i.test(combined);
  let jurisdiction: Jurisdiction = "unknown";
  if (states.length === 1 && !centralMarker) jurisdiction = "state";
  else if (states.length === 0 || centralMarker) jurisdiction = "central";
  else jurisdiction = "unknown";

  return { jurisdiction, states, gstCodes, forms, sections };
}

export function detectJurisdiction(text: string): JurisdictionContext {
  const states = [...new Set([...exactAliases(text), ...statesFromGstinCodes(extractGstinCodes(text))])].sort();
  if (!states.length) return { kind: "none" };
  if (states.length === 1) return { kind: "single", states };
  return { kind: "ambiguous", states };
}

export function jurisdictionKey(context: JurisdictionContext): string {
  if (context.kind === "single") return `state:${context.states.join("|")}`;
  if (context.kind === "ambiguous") return `ambiguous:${context.states.join("|")}`;
  return "central-or-general";
}

export function isStateEligible(metadata: { jurisdiction: Jurisdiction; states: string[] }, states: string[]): boolean {
  return metadata.jurisdiction === "state" && states.some((state) => metadata.states.includes(state));
}
