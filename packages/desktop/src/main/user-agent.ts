const SYSTEMS: Readonly<Record<string, string>> = {
  win32: 'Windows NT 10.0; Win64; x64',
  darwin: 'Macintosh; Intel Mac OS X 10_15_7',
  linux: 'X11; Linux x86_64',
};
const SYSTEM_NAMES: Readonly<Record<string, string>> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
};

/**
 * What Chrome of the same version sends, which has been the same on every
 * computer with one system since 2022, plus Gloren's name at the end. Edge and
 * Opera do the same. Sites that look for Chrome find it, and sites that want to
 * know better can.
 */
export function userAgent(platform: string, chromium: string, version: string): string {
  const [major] = chromium.split('.');
  const [first, second] = version.split('.');
  return `Mozilla/5.0 (${SYSTEMS[platform] ?? SYSTEMS.linux}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Gloren/${first}.${second}`;
}

/**
 * The client hints that every Chromium browser sends to secure sites, and that
 * Electron leaves out. They say the same as `navigator.userAgentData` in the
 * page: a made-up brand, so that sites do not come to rely on the list, and
 * Chromium. The rules are those of Chromium's user_agent_utils.cc.
 */
export function clientHints(platform: string, chromium: string): Record<string, string> {
  const major = Number.parseInt(chromium, 10);
  const signs = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
  const sign = (at: number) => signs[at % signs.length];
  const madeUp = `"Not${sign(major)}A${sign(major + 1)}Brand";v="${['8', '99', '24'][major % 3]}"`;
  const real = `"Chromium";v="${major}"`;
  return {
    'sec-ch-ua': (major % 2 === 0 ? [madeUp, real] : [real, madeUp]).join(', '),
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': `"${SYSTEM_NAMES[platform] ?? 'Linux'}"`,
  };
}

/**
 * The languages of the system, each followed by its plain form, as Chrome lists them. A Linux
 * without a language says `c` or `posix`, which is none, and which no other browser sends.
 */
export function acceptLanguages(system: readonly string[]): string {
  const known = system.filter((language) => /^[a-z]{2,3}(?:-|$)/i.test(language));
  const languages = new Set<string>();
  for (const [index, language] of known.entries()) {
    languages.add(language);
    const [plain = ''] = language.split('-');
    // `en-US, en-GB` has its `en` after both.
    if (!known.slice(index + 1).some((other) => other.split('-')[0] === plain)) {
      languages.add(plain);
    }
  }
  return [...languages].join(',') || 'en-US,en';
}
