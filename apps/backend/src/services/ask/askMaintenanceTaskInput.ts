const REQUEST_FRAMING = /^(?:(?:please|kindly)\s+)?(?:(?:i\s+(?:want|need)\s+to|i(?:['’]d|\s+would)\s+like\s+to|can\s+you|could\s+you|would\s+you|will\s+you|help\s+me(?:\s+to)?)\s+)/i;
const GENERIC_TASK_TITLE = /^(?:(?:an?|another|the)\s+)?(?:new\s+)?(?:maintenance(?: task| item| work)?|(?:task|item|chore|to-?do)|home maintenance)$/;

export function isMeaningfulMaintenanceTaskTitle(value: string): boolean {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ');
  return !GENERIC_TASK_TITLE.test(normalized);
}

export function extractMaintenanceTaskTitle(message: string): string | undefined {
  let title = message.trim()
    .replace(REQUEST_FRAMING, '')
    .replace(/^(?:please\s+)?(?:create|add|schedule|set up)\s+(?:(?:an?|the)\s+)?(?:(?:urgent|critical|high[- ]priority|low[- ]priority)\s+)?(?:(?:maintenance\s+)?task\s+(?:to|for)\s+|maintenance\s+(?:to\s+)?)/i, '')
    .replace(/^(?:please\s+)?(?:create|add|schedule|set up)\s+(?:(?:an?|the)\s+)?/i, '')
    .replace(/^(?:please\s+)?(?:remind me to|put on my maintenance list)\s+/i, '')
    // "create a reminder for checking the smoke alarms in april": "reminder for" is framing, not the title.
    .replace(/^(?:(?:an?|another)\s+)?reminder\s+(?:to|for|about)\s+/i, '')
    // "new maintenance task replace water filter", "put dryer vent cleaning on my list": the command words are not the title (browser run 2026-12-13).
    .replace(/^(?:(?:an?|another)\s+)?new\s+(?:maintenance\s+)?(?:task|item|to-?do|reminder)(?:\s*[:\-–]\s*|\s+(?:to|for)\s+|\s+)/i, '')
    .replace(/^(?:please\s+)?(?:put|stick|throw)\s+/i, '')
    .replace(/\s+(?:to|on|onto|in|into)\s+(?:my|the|our)\s+(?:maintenance\s+|to-?do\s+|task\s+)?(?:list|tasks|to-?dos?|to-?do list|schedule|calendar)\s*$/i, '');
  title = title.split(/\b(?:today|tomorrow|next week|next month|in \d{1,3} (?:days?|weeks?|months?)|on \d{4}-\d{2}-\d{2}|by \d{4}-\d{2}-\d{2}|daily|weekly|monthly|quarterly|annually|annual|every (?:day|week|month|year|three months|3 months)|twice a year|semi[ -]?annually|urgent|high priority|low priority|estimated cost|for \$|(?:in|by|on|for|to|until|before|around)\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?))\b/i)[0]
    .replace(/[.,;:!?\s]+$/g, '')
    .trim();
  if (!title || !isMeaningfulMaintenanceTaskTitle(title)) return undefined;
  return `${title.charAt(0).toUpperCase()}${title.slice(1)}`.slice(0, 160);
}
