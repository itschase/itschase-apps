const unavailable = new Set(["unverified", "not_visible", "ambiguous", "withheld", "too_long"]);
const contentKinds = new Set(["video", "photo", "shop", "drama", "unknown"]);
const fields = { handle: 24, name: 48, category: 48, caption: 120, product: 80 };
const sensitive = /\b(?:bearer|password|passcode|passwd|otp|captcha|verification|verify|security|token|secret|credentials?|api[ -]?key|recovery|login|log in|sign in|e-?mail|phone|whatsapp|telegram|discord|address|call me|text me|contact|private|inbox|direct message|dm(?:s| me)?|code)\b/i;

export function hasKeys(value, ...keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function validPublicField(key, value) {
  if (typeof value !== "string" || !value.length || value.length > fields[key]) return false;
  if (key === "handle") {
    return /^[A-Za-z0-9][A-Za-z0-9_.]*(?![\s\S])/.test(value) && /[A-Za-z]/.test(value) &&
      !/\.{2}|\d{5}|^(?:gh[opsu]_|github_pat_|sk_|xox[baprs]-|AKIA|eyJ)/i.test(value) &&
      !sensitive.test(value.replace(/[._]/g, " "));
  }
  // A plain excerpt can carry useful context without permitting links, mentions,
  // phone numbers, identifiers, markup, control characters or opaque tokens.
  return /^[A-Za-z0-9][A-Za-z0-9 '’.,!?&()#-]*$/.test(value) && /[A-Za-z]/.test(value) &&
    value === value.trim() && !/ {2}|\.(?! |$)|\d{3}|[A-Za-z0-9]{24}/.test(value) &&
    (value.match(/\d/g)?.length ?? 0) <= 4 && !sensitive.test(value);
}

export function validFlag(flag) {
  return hasKeys(flag, "kind", "content", "fields") && flag.kind === "flag" &&
    contentKinds.has(flag.content) && hasKeys(flag.fields, ...Object.keys(fields)) &&
    Object.keys(fields).every(key => {
      const field = flag.fields[key];
      return (hasKeys(field, "status", "value") && field.status === "visible" && validPublicField(key, field.value)) ||
        (hasKeys(field, "status") && unavailable.has(field.status));
    });
}
