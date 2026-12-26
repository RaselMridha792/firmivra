/** A service's name without its last "Services" or "Service": "Payroll Services" is "Payroll". */
const core = (name: string) => name.trim().replace(/\s+services?$/i, '');

const mentions = (text: string, name: string) => {
  const words = core(name)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  return (
    words !== '' && new RegExp(`(^|[^\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, 'iu').test(text)
  );
};

/**
 * Intake guide A SH-04.3: checks an agreement's whole text, not just its title. Answers the names
 * of the firm's other services that it speaks of when it never names its own, as when Payroll's
 * agreement is pasted for Bookkeeping; none when it names its own service or no service at all.
 */
export function otherServicesNamed(text: string, service: string, services: string[]): string[] {
  if (mentions(text, service)) return [];
  return services.filter((name) => core(name) !== core(service) && mentions(text, name));
}
