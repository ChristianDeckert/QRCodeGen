export const FONT_STACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function cssFont(weight: number, px: number): string {
  return `${weight} ${px}px ${FONT_STACK}`;
}
