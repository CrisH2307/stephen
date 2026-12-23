/** One plain line for the model with the Mac's local date, time and zone: "Local time now: Monday 21 December 2026, 5:42 PM (America/Toronto)." */
export function localTimeLine(now: Date = new Date(), timeZone?: string): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const part = (opts: Intl.DateTimeFormatOptions, locale: string) => {
    const parts = new Intl.DateTimeFormat(locale, { ...opts, timeZone: zone }).formatToParts(now);
    return (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  };
  const d = part({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, 'en-GB');
  const t = part({ hour: 'numeric', minute: '2-digit', hour12: true }, 'en-US');
  return `Local time now: ${d('weekday')} ${d('day')} ${d('month')} ${d('year')}, ${t('hour')}:${t('minute')} ${t('dayPeriod').toUpperCase()} (${zone}).`;
}
