// Common first milestones by kind of project, offered as choices next to the typed answer. They are examples to pick from: none is added by itself.
const ideas = (...names: string[]) => names;
export const PROJECT_MILESTONE_IDEAS: Record<string, string[]> = {
  ROOF_REPLACEMENT: ideas('Materials delivered', 'Old roof removed', 'New roof installed', 'Final inspection'),
  HVAC_REPLACEMENT: ideas('Equipment ordered', 'Old unit removed', 'New unit installed', 'System tested'),
  HVAC_REPAIR: ideas('Problem diagnosed', 'Parts ordered', 'Repair finished', 'System tested'),
  KITCHEN_REMODEL: ideas('Design agreed', 'Cabinets ordered', 'Old kitchen removed', 'Countertops installed'),
  BATHROOM_REMODEL: ideas('Design agreed', 'Old bathroom removed', 'Plumbing roughed in', 'Tile finished'),
  ELECTRICAL_PANEL: ideas('Permit approved', 'Power shutoff scheduled', 'Panel installed', 'Inspection passed'),
  PLUMBING_REPIPING: ideas('Permit approved', 'New pipes installed', 'Pressure test passed', 'Walls closed up'),
  WATER_HEATER: ideas('New unit ordered', 'Old unit removed', 'New unit installed', 'Checked for leaks'),
  FOUNDATION_WORK: ideas('Engineer visit done', 'Repair plan agreed', 'Repair finished', 'Final inspection'),
  WINDOW_REPLACEMENT: ideas('Windows measured', 'Windows ordered', 'Windows installed', 'Trim finished'),
  FLOORING: ideas('Materials chosen', 'Old floor removed', 'New floor installed', 'Trim finished'),
  PAINTING_INTERIOR: ideas('Surfaces prepared', 'Primer finished', 'First coat finished', 'Final check'),
  PAINTING_EXTERIOR: ideas('Surfaces cleaned', 'Repairs and primer finished', 'First coat finished', 'Final check'),
  DECK_PATIO: ideas('Design agreed', 'Materials delivered', 'Base or frame finished', 'Surface finished'),
  ADDITION: ideas('Plans approved', 'Permit approved', 'Foundation finished', 'Framing finished'),
  SEWER_LINE: ideas('Camera inspection done', 'Permit approved', 'New line installed', 'Yard restored'),
  SOLAR_INSTALLATION: ideas('Design approved', 'Permit approved', 'Panels installed', 'Utility connection approved'),
  LANDSCAPING_MAJOR: ideas('Design agreed', 'Ground prepared', 'Hard surfaces finished', 'Planting finished'),
  GENERAL_REPAIR: ideas('Problem confirmed', 'Parts bought', 'Repair finished', 'Result checked'),
  CUSTOM: ideas('Plan agreed', 'Materials ready', 'Work started', 'Final check'),
};
