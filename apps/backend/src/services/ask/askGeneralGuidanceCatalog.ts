import { GUIDANCE_ROLES, type GuidanceGovernance } from './askGeneralGuidanceGovernance';

export const ASK_GENERAL_GUIDANCE_CATALOG_VERSION = '2026-11-22.v1';

export interface AskGeneralGuidanceEntry {
  id: string;
  title: string;
  guidance: string;
  keywords: readonly string[];
  /** BICC-ANS-014: ownership, evidence basis, scope, exclusions, boundary, review state and dates. */
  governance?: GuidanceGovernance;
}

/**
 * Code-owned, reviewable educational guidance used only when no property is
 * selected. Entries are intentionally bounded and never make a diagnosis,
 * code-compliance determination, or property-specific claim.
 */
export const ASK_GENERAL_GUIDANCE_CATALOG: readonly AskGeneralGuidanceEntry[] = Object.freeze([
  {
    id: 'basement-dampness-causes',
    title: 'Common causes of basement dampness',
    keywords: ['basement', 'damp', 'dampness', 'moisture', 'wet', 'seepage'],
    guidance: 'Basement dampness commonly comes from exterior drainage or grading, blocked gutters or downspouts, plumbing leaks, groundwater seepage, or condensation. Identify the moisture source before choosing a repair, and use a qualified professional when water is persistent, structural movement is visible, or electrical equipment may be affected.',
    governance: {
      topicFamily: 'moisture-and-water', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Moisture and drainage basics: Drainage, grading and moisture-source identification in general terms.", exclusions: ["diagnosing a specific basement", "mold remediation", "structural assessment"],
      boundary: "Persistent moisture, mold, or structural signs need a qualified professional.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'gutter-inspection-frequency',
    title: 'Gutter inspection and cleaning',
    keywords: ['gutter', 'gutters', 'downspout', 'downspouts', 'clean', 'cleaning'],
    guidance: 'Inspect gutters and downspouts at least in spring and fall and after major storms. Homes under heavy tree cover may need more frequent checks. Clear visible debris, confirm downspouts discharge away from the foundation, and avoid unsafe ladder work.',
    governance: {
      topicFamily: 'seasonal-exterior-care', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Gutter and downspout routine care: General inspection cadence.", exclusions: ["roof or fascia repair", "structural assessment"],
      boundary: "Work at height and storm damage need appropriate safety measures or a professional.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'hvac-filter-frequency',
    title: 'HVAC filter checks',
    keywords: ['hvac', 'furnace', 'heater', 'filter', 'filters', 'air conditioner'],
    guidance: 'Check the HVAC filter about monthly during heavy heating or cooling use and replace it when dirty or according to the equipment and filter manufacturer. Pets, construction dust, smoke, and high system usage can shorten the interval.',
    governance: {
      topicFamily: 'hvac-basics', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Filter check cadence: General filter checking.", exclusions: ["equipment diagnosis", "efficiency or warranty determinations"],
      boundary: "Follow the equipment and filter manufacturer instructions.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'smoke-co-alarm-care',
    title: 'Smoke and carbon-monoxide alarm care',
    keywords: ['smoke', 'carbon monoxide', 'alarm', 'alarms', 'detector', 'detectors'],
    guidance: 'Test smoke and carbon-monoxide alarms regularly using the manufacturer instructions, replace batteries when indicated, and replace expired units according to their marked service life. Treat an active carbon-monoxide alarm or symptoms as an emergency: leave the building and contact emergency services.',
    governance: {
      topicFamily: 'life-safety-alarms', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Alarm testing and replacement basics: General alarm care.", exclusions: ["an active alarm or emergency", "installation code requirements"],
      boundary: "An alarm sounding or a suspected leak is an emergency: leave and call emergency services.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'water-heater-maintenance',
    title: 'Water-heater maintenance basics',
    keywords: ['water heater', 'waterheater', 'tank', 'sediment', 'flush'],
    guidance: 'Inspect a water heater periodically for leaks, corrosion, unusual sounds, and venting problems. Follow the manufacturer guidance for sediment flushing and anode inspection; shut down the unit and contact a qualified professional if leaking water, combustion problems, or unsafe venting is suspected.',
    governance: {
      topicFamily: 'plumbing-and-water-heating', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Routine water-heater observation: General inspection and flushing guidance.", exclusions: ["gas or electrical repair", "a specific unit diagnosis"],
      boundary: "Gas, venting, leak and shutdown concerns need a qualified professional.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'roof-observation',
    title: 'Routine roof observation',
    keywords: ['roof', 'roofing', 'shingle', 'shingles', 'flashing'],
    guidance: 'Observe the roof from the ground and check the attic or upper ceilings for leaks after major storms. Missing materials, damaged flashing, active leakage, or sagging warrants professional inspection. Avoid walking on a roof unless you are trained and equipped to do so safely.',
    governance: {
      topicFamily: 'seasonal-exterior-care', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Ground-level roof observation: Routine observation.", exclusions: ["roof repair estimates", "storm-damage claims"],
      boundary: "Missing materials, leakage or sagging need a qualified roofer.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'sump-pump-check',
    title: 'Sump-pump readiness',
    keywords: ['sump', 'pump', 'backup', 'pit'],
    guidance: 'Check that the sump pit is clear, the discharge path is unobstructed, and the pump and any backup power source operate according to manufacturer instructions. Test before wet seasons and address repeated cycling or failure with a qualified professional.',
    governance: {
      topicFamily: 'moisture-and-water', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: "Sump-pump readiness checks: General readiness checks.", exclusions: ["pump sizing", "flood damage claims"],
      boundary: "Persistent water entry needs a qualified professional.",
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'electrical-breaker-safety',
    title: 'Circuit breaker and outlet safety basics',
    keywords: ['breaker', 'tripping', 'outlet', 'gfci', 'electrical', 'panel'],
    guidance: 'A circuit breaker that trips repeatedly or an outlet that feels warm, sparks, or smells of burning signals a fault rather than normal operation. Test GFCI outlets monthly using the built-in test and reset buttons, avoid overloading power strips, and stop using a suspect circuit until a licensed electrician inspects it.',
    governance: {
      topicFamily: 'electrical-safety', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Routine breaker and GFCI awareness: General electrical safety cues.', exclusions: ['panel rewiring', 'fault diagnosis', 'code compliance'],
      boundary: 'Burning odors, sparks, shocks, or repeated trips require a licensed electrician or emergency services.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'winter-pipe-freeze-prevention',
    title: 'Preventing frozen pipes in cold weather',
    keywords: ['freeze', 'frozen', 'winterize', 'spigot', 'hose', 'pipes'],
    guidance: 'Before freezing temperatures arrive, disconnect exterior hoses, shut off and drain exterior hose bibs where valves exist, insulate exposed pipes in unheated spaces, and keep interior temperatures steady. Opening sink cabinets along exterior walls during severe cold helps warm air circulate around supply lines.',
    governance: {
      topicFamily: 'seasonal-winterization', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Cold-weather pipe care: General freeze-prevention steps.', exclusions: ['burst pipe remediation', 'thawing with open flame'],
      boundary: 'Never use open flames to thaw pipes; shut off the main water valve and call a licensed plumber if a pipe bursts.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'dryer-vent-fire-prevention',
    title: 'Clothes dryer vent and lint care',
    keywords: ['dryer', 'lint', 'vent', 'exhaust', 'laundry'],
    guidance: 'Clean the lint screen before every load and inspect the exterior exhaust hood periodically to verify strong airflow and an unobstructed flap. Rigid or semi-rigid metal ducting is safer than flexible foil or plastic transitions, and longer drying times are a common sign that the vent duct needs professional cleaning.',
    governance: {
      topicFamily: 'appliance-care', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Dryer airflow and lint maintenance: Routine fire-prevention care.', exclusions: ['gas dryer repair', 'appliance diagnostics'],
      boundary: 'Overheating, burning smells, or gas odor require immediate shutdown and a qualified technician.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'refrigerator-coil-maintenance',
    title: 'Refrigerator coil and seal upkeep',
    keywords: ['refrigerator', 'fridge', 'coils', 'gasket', 'condenser'],
    guidance: 'Vacuum accessible condenser coils periodically after unplugging the unit, check that door gaskets seal cleanly around the perimeter, and leave manufacturer-recommended clearance behind and above the cabinet for airflow. Warm interior temperatures or continuous running warrant technician inspection.',
    governance: {
      topicFamily: 'appliance-care', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Routine refrigerator upkeep: General coil and gasket care.', exclusions: ['refrigerant handling', 'compressor repair'],
      boundary: 'Unplug appliances before cleaning coils and leave sealed-system repairs to a qualified technician.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'foundation-grading-drainage',
    title: 'Foundation grading and surface drainage',
    keywords: ['foundation', 'grading', 'slope', 'runoff', 'soil'],
    guidance: 'Surface soil around a foundation should generally slope away from the structure so rainwater drains outward rather than pooling near walls. Keep mulch and soil below siding edges, extend downspouts clear of the foundation, and have widening cracks or bowing walls evaluated by a structural engineer.',
    governance: {
      topicFamily: 'exterior-structure', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Surface water management: General grading principles.', exclusions: ['structural diagnosis', 'underpinning design'],
      boundary: 'Active shifting, stair-step masonry cracking, or bowing walls require a licensed structural engineer.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'attic-ventilation-insulation',
    title: 'Attic ventilation and insulation basics',
    keywords: ['attic', 'insulation', 'soffit', 'ridge', 'ice dam'],
    guidance: 'Balanced intake and exhaust ventilation along with continuous attic floor insulation helps moderate roof-deck temperatures and reduce condensation or ice-dam risk. Keep soffit vents clear of insulation baffles and have moisture staining or frost on sheathing inspected by a qualified contractor.',
    governance: {
      topicFamily: 'energy-and-envelope', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Attic airflow and thermal envelope basics: General concepts.', exclusions: ['asbestos or vermiculite testing', 'energy audit certification'],
      boundary: 'Do not disturb suspect legacy insulation such as vermiculite without accredited testing.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'homeowners-insurance-review-basics',
    title: 'Reviewing homeowners insurance basics',
    keywords: ['deductible', 'replacement cost', 'policy', 'endorsement', 'umbrella'],
    guidance: 'When reviewing a homeowners policy annually, compare dwelling coverage against current rebuild costs, verify wind/hail or percentage deductibles, and note exclusions such as flood or sewer backup that typically require separate policies or endorsements. Confirm any coverage questions directly with a licensed insurance agent or carrier.',
    governance: {
      topicFamily: 'insurance-basics', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'General policy literacy: Common coverage terms and annual checkups.', exclusions: ['coverage determinations', 'claims advice', 'policy pricing'],
      boundary: 'Only the insurer or a licensed agent can confirm coverage terms or claim eligibility.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'home-warranty-vs-insurance',
    title: 'Home warranties versus homeowners insurance',
    keywords: ['home warranty', 'service contract', 'wear and tear', 'breakdown'],
    guidance: 'Homeowners insurance generally addresses sudden, accidental perils such as fire or storm damage, whereas a home warranty is a service contract that may cover wear-and-tear breakdowns of listed systems and appliances subject to service fees, caps, and exclusions. Read the contract schedule carefully before relying on coverage.',
    governance: {
      topicFamily: 'warranty-and-protection', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Protection-product distinctions: General differences between warranties and insurance.', exclusions: ['contract interpretation', 'claim outcomes'],
      boundary: 'Review the written service contract or consult the provider for specific eligibility rules.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'buyer-home-inspection-basics',
    title: 'What a general home inspection covers',
    keywords: ['home inspection', 'inspector', 'walkthrough', 'contingency', 'defects'],
    guidance: 'A general home inspection is a visual, non-invasive review of accessible major systems such as roofing, structure, plumbing, electrical, and HVAC at a point in time. Specialized areas like sewer lines, chimneys, radon, pests, or wells often require separate add-on inspections during the contingency period.',
    governance: {
      topicFamily: 'buyer-due-diligence', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Buyer inspection expectations: General scope and common specialty add-ons.', exclusions: ['legal contingency advice', 'repair cost guarantees'],
      boundary: 'Rely on licensed inspectors and real-estate professionals for property-specific findings and contract deadlines.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'buyer-closing-costs-escrow-basics',
    title: 'Understanding closing costs and escrow',
    keywords: ['closing costs', 'escrow', 'title insurance', 'loan estimate', 'earnest money'],
    guidance: 'Closing costs typically combine lender charges, title and recording fees, prepaid taxes and insurance, and initial escrow reserves, separate from the down payment. Comparing the Loan Estimate and the Closing Disclosure line by line helps buyers spot fee changes before closing day.',
    governance: {
      topicFamily: 'buyer-financing-basics', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'Closing-process literacy: Common cost categories and disclosure documents.', exclusions: ['lending advice', 'tax advice', 'legal advice'],
      boundary: 'Confirm binding loan terms, settlement figures, and legal obligations with the lender, title company, or real-estate attorney.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
  {
    id: 'maintenance-reserve-planning-basics',
    title: 'Planning a home maintenance reserve',
    keywords: ['reserve fund', 'maintenance budget', 'saving', 'emergency fund', 'upkeep'],
    guidance: 'Setting aside a dedicated home reserve helps absorb both routine annual upkeep and major system replacements like roofs, water heaters, and HVAC equipment. Tracking approximate system ages alongside expected service lives makes multi-year budgeting more predictable than relying on a single flat rule of thumb.',
    governance: {
      topicFamily: 'maintenance-planning', owner: GUIDANCE_ROLES.owner, evidenceBasis: 'UNRECORDED',
      scope: 'General reserve-planning concepts: Routine versus capital upkeep.', exclusions: ['personalized financial advice', 'tax planning'],
      boundary: 'Use licensed financial or tax advisors for personalized investment or tax decisions.',
      safetyReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.safetyReviewer, reviewedOn: null },
      editorialReview: { status: 'PENDING', reviewer: GUIDANCE_ROLES.editor, reviewedOn: null },
      lastAuthored: '2026-11-22', nextReview: '2027-05-22',
    },
  },
]);

function normalizedTokens(value: string): Set<string> {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2));
}

export function selectAskGeneralGuidance(message: string): AskGeneralGuidanceEntry | null {
  const normalized = message.toLowerCase();
  const questionTokens = normalizedTokens(message);
  let best: { entry: AskGeneralGuidanceEntry; score: number } | null = null;
  for (const entry of ASK_GENERAL_GUIDANCE_CATALOG) {
    const score = entry.keywords.reduce((total, keyword) => {
      const phrase = keyword.toLowerCase();
      if (phrase.includes(' ')) return total + (normalized.includes(phrase) ? 2 : 0);
      return total + (questionTokens.has(phrase) ? 1 : 0);
    }, 0);
    if (score > 0 && (!best || score > best.score)) best = { entry, score };
  }
  return best?.entry ?? null;
}
