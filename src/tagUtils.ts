const INVISIBLE_CHARS = /[\u200B-\u200D\uFEFF]/g;
const WHITESPACE_RUN = /\s+/g;

export function normalizeTag(tag: string): string {
  const sanitized = tag
    .replace(INVISIBLE_CHARS, '')
    .replace(WHITESPACE_RUN, ' ')
    .trim();

  if (!sanitized) return 'Item';
  return sanitized.charAt(0).toUpperCase() + sanitized.slice(1).toLowerCase();
}

export function normalizeTagColorMap(
  tagColors: Record<string, string> | undefined
): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!tagColors) return normalized;

  for (const [tag, color] of Object.entries(tagColors)) {
    normalized[normalizeTag(tag)] = color;
  }

  return normalized;
}

/** Black or white, whichever reads better on the given `#rrggbb` color. */
export function getContrastTextColor(bgColor: string): string {
  const hex = bgColor.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? '#000000' : '#ffffff';
}

/**
 * Class for a color that is hard to tell from the background: near black on a
 * dark theme, near white on a light one. styles.css gives it an outline.
 */
export function getFaintColorClass(color: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!match) return '';

  const [r, g, b] = match.slice(1).map((hex) => {
    const channel = parseInt(hex, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  if (luminance < 0.02) return 'budget-color-near-black';
  if (luminance > 0.85) return 'budget-color-near-white';
  return '';
}
