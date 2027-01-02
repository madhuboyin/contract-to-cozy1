import { getAskPropertyTimezone } from '../askExecutionContext';

export function buyerAppointmentText(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: getAskPropertyTimezone(), timeZoneName: 'short',
  }).format(new Date(value));
}
