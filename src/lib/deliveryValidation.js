export function normalizeWhatsAppNumber(value) {
  if (typeof value !== "string") return "";
  const recipient = value.trim().replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(recipient) ? recipient : "";
}

export function normalizeEmailAddress(value) {
  if (
    typeof value !== "string" ||
    value.length > 254 ||
    /[\x00-\x1f\x7f<>",;\\]/.test(value)
  ) {
    return "";
  }

  const recipient = value.trim();
  if (!recipient || recipient.length > 254 || recipient.includes("..")) {
    return "";
  }

  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(recipient)
    ? recipient
    : "";
}
