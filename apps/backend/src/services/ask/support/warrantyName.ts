// How a warranty is named in Ask copy: "the Owens Corning warranty", but "the Acme Home Warranty", never "the Acme Home Warranty warranty"
// (browser run 2026-12-15). Display only: routing messages keep their own wording. Pure, no imports.
export const warrantyName = (provider: string): string => {
  const name = provider.trim();
  return /\bwarrant(?:y|ies)$/i.test(name) ? name : `${name} warranty`;
};
