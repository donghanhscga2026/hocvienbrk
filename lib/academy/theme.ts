import { getDefaultThemeColors, type ThemeColors } from '@/app/contexts/theme-config'
import { normalizeWebsitePalette, websiteTheme } from '@/lib/website/theme'

export const ACADEMY_THEME_TOKENS = [
  'primary', 'onPrimary', 'surface', 'onSurface',
  'background', 'muted', 'accent', 'outline',
] as const satisfies readonly (keyof ThemeColors)[]

export type AcademyThemeToken = typeof ACADEMY_THEME_TOKENS[number]

const HEX = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i

export function isThemeColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value.trim())
}

/**
 * Bộ màu nhận diện của site academy: Theme.colors của SiteProfile phủ lên
 * preset mặc định sẵn có của dự án. Token thiếu/sai định dạng dùng preset,
 * không phát sinh palette cứng riêng cho academy.
 */
export function academyThemeColors(raw: unknown): ThemeColors {
  const defaults = getDefaultThemeColors()
  const palette = normalizeWebsitePalette(raw)
  const source = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {}
  const pick = (token: AcademyThemeToken, alias?: string) => {
    const direct = source[token]
    if (isThemeColor(direct)) return direct.trim()
    if (alias && isThemeColor(alias)) return alias
    return defaults[token]
  }
  return {
    primary: pick('primary', palette.primary),
    onPrimary: pick('onPrimary', palette.onPrimary),
    surface: pick('surface', palette.surface),
    onSurface: pick('onSurface', palette.foreground),
    background: pick('background', palette.background),
    muted: pick('muted', palette.muted),
    accent: pick('accent', palette.accent),
    outline: pick('outline', palette.outline),
  }
}

/**
 * CSS variables cho toàn bộ giao diện academy, sinh bằng websiteTheme() sẵn
 * có (kèm kiểm/chỉnh tương phản). Component chỉ dùng var(--color-*) hoặc
 * class brk ánh xạ từ các biến này.
 */
export function academyThemeStyle(raw: unknown) {
  const colors = academyThemeColors(raw)
  const theme = websiteTheme(colors.primary, colors.background, colors)
  return { colors, dark: theme.dark, style: theme.style }
}

export function sanitizeThemeColors(raw: unknown): ThemeColors | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const result = {} as ThemeColors
  for (const token of ACADEMY_THEME_TOKENS) {
    const value = source[token]
    if (!isThemeColor(value)) return null
    result[token] = value.trim()
  }
  return result
}
