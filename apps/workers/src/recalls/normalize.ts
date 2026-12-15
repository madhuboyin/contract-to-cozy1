// apps/workers/src/recalls/normalize.ts
export function normManufacturer(s?: string | null): string {
    if (!s) return '';
    return s
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[^a-z0-9 ]/g, '')
      .trim();
  }
  
  export function normModel(s?: string | null): string {
    if (!s) return '';
    return s
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]/g, ''); // aggressive: remove punctuation/spaces
  }
  
  const GENERIC_COMPANY_WORDS = new Set(['inc', 'incorporated', 'llc', 'ltd', 'limited', 'co', 'corp', 'corporation', 'company', 'companies', 'group', 'trading', 'international', 'intl', 'industries', 'industrial', 'manufacturing', 'mfg', 'products', 'home', 'usa', 'us', 'america', 'the', 'and', 'of', 'brands', 'enterprises', 'global', 'holdings', 'technology', 'technologies', 'appliances', 'electronics']);

  /**
   * Same maker when one name's words all appear, in order, as whole words of the other ("ge" and "ge appliances").
   * Raw substring containment matched across word boundaries, so an unrelated toy importer's name matched a furnace maker (browser re-run 2026-12-15, CP-01).
   */
  export function includesEither(a: string, b: string): boolean {
    if (!a || !b) return false;
    // A name made only of company words ("trading", "inc", "home products") says nothing about who made the item.
    const distinctive = (name: string) => name.split(' ').some((word) => !GENERIC_COMPANY_WORDS.has(word));
    const contains = (outer: string, inner: string) => distinctive(inner) && ` ${outer} `.includes(` ${inner} `);
    return contains(a, b) || contains(b, a);
  }

  /**
   * W3 (recall): model numbers are precise identifiers, not fuzzy text —
   * naive substring containment (includesEither) lets a short recall model
   * like "5024" false-match an unrelated asset model like "125024",
   * producing a 95%-confidence match that (for a verified inventory item)
   * gets auto-marked APPLICABLE with no homeowner confirmation. Model
   * comparison requires exact equality after normalization; manufacturer
   * names keep the looser includesEither check (brand-name variants like
   * "GE" vs "GE Appliances" are a legitimate case there, and a
   * manufacturer-only match already falls into the safer
   * NEEDS_CONFIRMATION bucket regardless of this function).
   */
  export function exactModelMatch(a: string, b: string): boolean {
    return !!a && !!b && a === b;
  }
