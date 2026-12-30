import { isRecord, nextLocalId } from '@tools/core';

export const RESUME_SCHEMA_VERSION = 1 as const;
export const RESUME_JSON_MAX_BYTES = 1024 * 1024;
export const RESUME_SECTION_KEYS = [
  'summary',
  'experience',
  'education',
  'skills',
  'projects',
  'certifications',
] as const;

export type ResumeSectionKey = (typeof RESUME_SECTION_KEYS)[number];
export type ResumeTemplateId = 'classic' | 'minimal' | 'compact';
export type ResumePageSize = 'letter' | 'a4';
export type ResumeDensity = 'compact' | 'standard' | 'relaxed';

export const RESUME_SECTION_LABELS: Readonly<Record<ResumeSectionKey, string>> = {
  summary: 'Summary',
  experience: 'Experience',
  education: 'Education',
  skills: 'Skills',
  projects: 'Projects',
  certifications: 'Certifications',
};

export interface ResumeLink {
  readonly id: string;
  readonly label: string;
  readonly url: string;
}
export interface ResumeBasics {
  readonly fullName: string;
  readonly headline: string;
  readonly location: string;
  readonly email: string;
  readonly phone: string;
  readonly website: string;
  readonly links: readonly ResumeLink[];
}
export interface ResumeExperienceItem {
  readonly id: string;
  readonly role: string;
  readonly company: string;
  readonly location: string;
  readonly dateRange: string;
  readonly bullets: readonly string[];
}
export interface ResumeEducationItem {
  readonly id: string;
  readonly institution: string;
  readonly degree: string;
  readonly dates: string;
  readonly honors: string;
}
export interface ResumeSkillGroup {
  readonly id: string;
  readonly category: string;
  readonly items: readonly string[];
}
export interface ResumeProjectItem {
  readonly id: string;
  readonly name: string;
  readonly roleOrTech: string;
  readonly dates: string;
  readonly url: string;
  readonly bullets: readonly string[];
}
export interface ResumeCertificationItem {
  readonly id: string;
  readonly name: string;
  readonly issuer: string;
  readonly date: string;
  readonly url: string;
}
export type ResumeSectionVisibility = Readonly<Record<ResumeSectionKey, boolean>>;

export interface ResumeDocument {
  readonly schemaVersion: typeof RESUME_SCHEMA_VERSION;
  readonly template: ResumeTemplateId;
  readonly pageSize: ResumePageSize;
  readonly density: ResumeDensity;
  readonly sectionOrder: readonly ResumeSectionKey[];
  readonly sectionVisibility: ResumeSectionVisibility;
  readonly basics: ResumeBasics;
  readonly summary: string;
  readonly experience: readonly ResumeExperienceItem[];
  readonly education: readonly ResumeEducationItem[];
  readonly skills: readonly ResumeSkillGroup[];
  readonly projects: readonly ResumeProjectItem[];
  readonly certifications: readonly ResumeCertificationItem[];
}

export type ResumeImportErrorCode =
  | 'FILE_TOO_LARGE'
  | 'INVALID_JSON'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'INVALID_SCHEMA';

export class ResumeImportError extends Error {
  readonly code: ResumeImportErrorCode;
  constructor(code: ResumeImportErrorCode, message: string) {
    super(message);
    this.name = 'ResumeImportError';
    this.code = code;
  }
}

export const nextResumeItemId = (prefix = 'item'): string => nextLocalId(prefix);

export const createDefaultSectionVisibility = (): ResumeSectionVisibility => ({
  summary: true,
  experience: true,
  education: true,
  skills: true,
  projects: true,
  certifications: true,
});

export function createBlankResume(): ResumeDocument {
  return {
    schemaVersion: RESUME_SCHEMA_VERSION,
    template: 'classic',
    pageSize: 'letter',
    density: 'standard',
    sectionOrder: [...RESUME_SECTION_KEYS],
    sectionVisibility: createDefaultSectionVisibility(),
    basics: {
      fullName: '',
      headline: '',
      location: '',
      email: '',
      phone: '',
      website: '',
      links: [],
    },
    summary: '',
    experience: [],
    education: [],
    skills: [],
    projects: [],
    certifications: [],
  };
}

export function createSampleResume(): ResumeDocument {
  const id = nextResumeItemId;
  return {
    ...createBlankResume(),
    basics: {
      fullName: 'Jordan Ellis',
      headline: 'Senior Software Engineer',
      location: 'Portland, OR',
      email: 'jordan.ellis@example.com',
      phone: '+1 (555) 018-4200',
      website: 'https://jordanellis.example.dev',
      links: [
        { id: id('link'), label: 'GitHub', url: 'https://github.com/jordan-ellis' },
        { id: id('link'), label: 'LinkedIn', url: 'https://linkedin.com/in/jordan-ellis' },
      ],
    },
    summary:
      'Product-focused software engineer with 7+ years of experience designing fast, accessible web applications and resilient local-first developer tools. Passionate about clean architecture, measurable performance, and pragmatic cross-functional delivery.',
    experience: [
      {
        id: id('exp'),
        role: 'Senior Frontend Engineer',
        company: 'Cascadia Cloud Systems',
        location: 'Portland, OR (Hybrid)',
        dateRange: '2022 – Present',
        bullets: [
          'Architected a client-side document workbench serving 85,000+ monthly active users with 99.98% crash-free sessions.',
          'Reduced initial JavaScript bundle payload by 48% through route-level code splitting and zero-dependency UI primitives.',
          'Mentored 4 engineers on TypeScript strictness, automated Playwright testing, and WCAG AA accessibility.',
        ],
      },
      {
        id: id('exp'),
        role: 'Software Engineer',
        company: 'Harborview Analytics',
        location: 'Seattle, WA',
        dateRange: '2019 – 2022',
        bullets: [
          'Built real-time query visualization dashboards cutting report preparation time from 25 minutes to under 2 minutes.',
          'Collaborated with design and product leads to ship a unified component library adopted across 6 internal applications.',
        ],
      },
    ],
    education: [
      {
        id: id('edu'),
        institution: 'Oregon State University',
        degree: 'B.S. in Computer Science',
        dates: '2015 – 2019',
        honors: 'GPA 3.85 · Dean’s List',
      },
    ],
    skills: [
      {
        id: id('skill'),
        category: 'Languages',
        items: ['TypeScript', 'JavaScript', 'Python', 'SQL', 'HTML/CSS'],
      },
      {
        id: id('skill'),
        category: 'Frameworks & Platforms',
        items: ['Vue 3', 'Node.js', 'Vite', 'Web Workers', 'Playwright', 'PostgreSQL'],
      },
    ],
    projects: [
      {
        id: id('proj'),
        name: 'Offline Budget Ledger',
        roleOrTech: 'TypeScript · PWA · Web Crypto',
        dates: '2024',
        url: 'https://github.com/jordan-ellis/offline-ledger',
        bullets: [
          'Open-source personal finance CSV analyzer running 100% locally in the browser with zero server storage.',
        ],
      },
    ],
    certifications: [
      {
        id: id('cert'),
        name: 'Certified Web Accessibility Specialist (WAS)',
        issuer: 'IAAP',
        date: '2023',
        url: 'https://www.accessibilityassociation.org/',
      },
    ],
  };
}

export function isResumeEmpty(doc: ResumeDocument): boolean {
  const { fullName, headline, location, email, phone, website, links } = doc.basics;
  return (
    [fullName, headline, location, email, phone, website, doc.summary].every((s) => !s.trim()) &&
    [links, doc.experience, doc.education, doc.skills, doc.projects, doc.certifications].every(
      (a) => !a.length,
    )
  );
}

/** Serializes a ResumeDocument into a permanent schemaVersion: 1 JSON Resume v1 compatible file. */
export function serializeResumeJson(doc: ResumeDocument): string {
  const { basics: b } = doc;
  return `${JSON.stringify(
    {
      schemaVersion: RESUME_SCHEMA_VERSION,
      basics: {
        name: b.fullName,
        label: b.headline,
        email: b.email,
        phone: b.phone,
        url: b.website,
        summary: doc.summary,
        location: { address: b.location },
        profiles: b.links.map(({ label, url }) => ({ network: label, url })),
      },
      work: doc.experience.map(
        ({ company: name, role: position, location, dateRange, bullets }) => ({
          name,
          position,
          location,
          dateRange,
          highlights: [...bullets],
        }),
      ),
      education: doc.education.map(({ institution, degree, dates: dateRange, honors: score }) => ({
        institution,
        degree,
        dateRange,
        score,
      })),
      skills: doc.skills.map(({ category: name, items }) => ({ name, keywords: [...items] })),
      projects: doc.projects.map(
        ({ name, roleOrTech: description, dates: dateRange, url, bullets }) => ({
          name,
          description,
          dateRange,
          url,
          highlights: [...bullets],
        }),
      ),
      certificates: doc.certifications.map(({ name, issuer, date, url }) => ({
        name,
        issuer,
        date,
        url,
      })),
      meta: {
        toolsResume: {
          template: doc.template,
          pageSize: doc.pageSize,
          density: doc.density,
          sectionOrder: [...doc.sectionOrder],
          sectionVisibility: { ...doc.sectionVisibility },
        },
      },
    },
    null,
    2,
  )}\n`;
}

const schemaErr = (msg: string) => new ResumeImportError('INVALID_SCHEMA', msg);

function readStr(obj: Record<string, unknown>, key: string, maxLen = 4000): string {
  const val = obj[key];
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') throw schemaErr(`Expected "${key}" to be a string.`);
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function readFirst(obj: Record<string, unknown>, keys: readonly string[], maxLen = 4000): string {
  for (const key of keys) {
    const val = readStr(obj, key, maxLen);
    if (val) return val;
  }
  return '';
}

function readArr(obj: Record<string, unknown>, key: string, max: number): unknown[] {
  const raw = obj[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw schemaErr(`Expected "${key}" to be an array.`);
  return raw.slice(0, max);
}

const readStrArr = (obj: Record<string, unknown>, key: string, max = 50, maxLen = 1000): string[] =>
  readArr(obj, key, max).map((e) => {
    if (typeof e !== 'string') throw schemaErr(`Expected items in "${key}" to be strings.`);
    return e.length > maxLen ? e.slice(0, maxLen) : e;
  });

const readObjArr = (
  obj: Record<string, unknown>,
  key: string,
  max = 60,
): Record<string, unknown>[] =>
  readArr(obj, key, max).map((e) => {
    if (!isRecord(e)) throw schemaErr(`Expected each entry in "${key}" to be an object.`);
    return e;
  });

function readDateRange(entry: Record<string, unknown>, keys: readonly string[]): string {
  const explicit = readFirst(entry, keys, 120);
  if (explicit) return explicit;
  const s = readStr(entry, 'startDate', 60).trim();
  const e = readStr(entry, 'endDate', 60).trim();
  return s && e ? `${s} – ${e}` : s ? `${s} – Present` : e;
}

function parseLocation(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'string') return raw.slice(0, 300);
  if (!isRecord(raw)) throw schemaErr('Expected "basics.location" to be a string or object.');
  return (
    readStr(raw, 'address', 300).trim() ||
    [
      readStr(raw, 'city', 120).trim(),
      readStr(raw, 'region', 120).trim(),
      readStr(raw, 'countryCode', 40).trim(),
    ]
      .filter(Boolean)
      .join(', ')
  );
}

const pickEnum = <T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.find((v) => v === raw) ?? fallback;

function parseSectionOrder(raw: unknown): ResumeSectionKey[] {
  const order: ResumeSectionKey[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const k = RESUME_SECTION_KEYS.find((x) => x === item);
      if (k && !order.includes(k)) order.push(k);
    }
  }
  for (const k of RESUME_SECTION_KEYS) if (!order.includes(k)) order.push(k);
  return order;
}

function parseSectionVisibility(raw: unknown): ResumeSectionVisibility {
  const d = createDefaultSectionVisibility();
  if (!isRecord(raw)) return d;
  const b = (k: ResumeSectionKey) => (typeof raw[k] === 'boolean' ? raw[k] : d[k]);
  return {
    summary: b('summary'),
    experience: b('experience'),
    education: b('education'),
    skills: b('skills'),
    projects: b('projects'),
    certifications: b('certifications'),
  };
}

const TOP_KEYS = ['basics', 'work', 'education', 'skills', 'projects', 'certificates'] as const;

/** Validates and imports a native schemaVersion: 1 `.resume.json` or open JSON Resume v1 document. */
export function parseResumeJson(rawText: string, byteLength?: number): ResumeDocument {
  if ((byteLength ?? new TextEncoder().encode(rawText).byteLength) > RESUME_JSON_MAX_BYTES) {
    throw new ResumeImportError(
      'FILE_TOO_LARGE',
      'Resume JSON file exceeds the 1 MB import limit.',
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ResumeImportError('INVALID_JSON', 'File is not valid JSON.');
  }
  if (!isRecord(parsed)) throw schemaErr('Resume JSON root must be an object.');

  if (parsed.schemaVersion !== undefined) {
    if (parsed.schemaVersion !== RESUME_SCHEMA_VERSION) {
      throw new ResumeImportError(
        'UNSUPPORTED_SCHEMA_VERSION',
        `Unsupported resume schemaVersion: ${JSON.stringify(parsed.schemaVersion)}.`,
      );
    }
  } else if (!TOP_KEYS.some((k) => parsed[k] !== undefined)) {
    throw schemaErr('JSON does not match .resume.json (schemaVersion 1) or JSON Resume format.');
  }
  if (parsed.basics !== undefined && parsed.basics !== null && !isRecord(parsed.basics)) {
    throw schemaErr('Expected "basics" to be an object.');
  }

  const b = isRecord(parsed.basics) ? parsed.basics : {};
  const metaObj = isRecord(parsed.meta) ? parsed.meta : {};
  const tm = isRecord(metaObj.toolsResume)
    ? metaObj.toolsResume
    : isRecord(metaObj.suiteResume)
      ? metaObj.suiteResume
      : {};

  return {
    schemaVersion: RESUME_SCHEMA_VERSION,
    template: pickEnum<ResumeTemplateId>(tm.template, ['classic', 'minimal', 'compact'], 'classic'),
    pageSize: pickEnum<ResumePageSize>(tm.pageSize, ['letter', 'a4'], 'letter'),
    density: pickEnum<ResumeDensity>(tm.density, ['compact', 'standard', 'relaxed'], 'standard'),
    sectionOrder: parseSectionOrder(tm.sectionOrder),
    sectionVisibility: parseSectionVisibility(tm.sectionVisibility),
    basics: {
      fullName: readFirst(b, ['name', 'fullName'], 200),
      headline: readFirst(b, ['label', 'headline'], 240),
      location: parseLocation(b.location),
      email: readStr(b, 'email', 240),
      phone: readStr(b, 'phone', 100),
      website: readFirst(b, ['url', 'website'], 500),
      links: readObjArr(b, 'profiles', 20).map((p) => ({
        id: nextResumeItemId('link'),
        label: readFirst(p, ['network', 'label', 'username'], 120),
        url: readStr(p, 'url', 500),
      })),
    },
    summary: readStr(b, 'summary') || readStr(parsed, 'summary'),
    experience: readObjArr(parsed, 'work').map((e) => {
      const hl = readStrArr(e, 'highlights');
      const fb = readStr(e, 'summary', 1000).trim();
      return {
        id: nextResumeItemId('exp'),
        role: readFirst(e, ['position', 'role'], 200),
        company: readFirst(e, ['name', 'company'], 200),
        location: readStr(e, 'location', 200),
        dateRange: readDateRange(e, ['dateRange']),
        bullets: hl.length ? hl : fb ? [fb] : [],
      };
    }),
    education: readObjArr(parsed, 'education').map((e) => {
      const st = readStr(e, 'studyType', 120).trim();
      const area = readStr(e, 'area', 160).trim();
      return {
        id: nextResumeItemId('edu'),
        institution: readStr(e, 'institution', 240),
        degree: readStr(e, 'degree', 240) || (st && area ? `${st} in ${area}` : st || area),
        dates: readDateRange(e, ['dateRange', 'dates']),
        honors: readFirst(e, ['score', 'honors'], 200),
      };
    }),
    skills: readObjArr(parsed, 'skills').map((e) => ({
      id: nextResumeItemId('skill'),
      category: readFirst(e, ['name', 'category'], 160),
      items: readStrArr(e, 'keywords'),
    })),
    projects: readObjArr(parsed, 'projects').map((e) => ({
      id: nextResumeItemId('proj'),
      name: readStr(e, 'name', 200),
      roleOrTech:
        readStr(e, 'description', 300) ||
        readStrArr(e, 'roles', 10, 120).join(', ') ||
        readStrArr(e, 'keywords', 15, 120).join(' · '),
      dates: readDateRange(e, ['dateRange', 'dates']),
      url: readStr(e, 'url', 500),
      bullets: readStrArr(e, 'highlights'),
    })),
    certifications: readObjArr(parsed, 'certificates').map((e) => ({
      id: nextResumeItemId('cert'),
      name: readStr(e, 'name', 200),
      issuer: readStr(e, 'issuer', 200),
      date: readStr(e, 'date', 100),
      url: readStr(e, 'url', 500),
    })),
  };
}

export function deriveResumeBasename(fullName: string): string {
  const slug = fullName
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug ? `${slug}-resume` : 'resume';
}

export function normalizeSafeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /^(?:javascript|data|vbscript|file):/i.test(trimmed)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.')
      ? u.href
      : null;
  } catch {
    return null;
  }
}

export const preNormalizePastedBullets = (text: string): string =>
  text.replace(/[\u25cf\u25aa\u25ab\u25e6\u2023\u2043\u25b8\u25b9]/g, '\u2022');

const WINANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);
const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
const NORMALIZABLE = new Set(
  '\t\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000' +
    '\u2010\u2011\u2012\u2212\u2044\u2032\u2033\u2190\u2192\u2194\u2264\u2265\u2260\u2248' +
    '\u2713\u2714\u2611\u2610\u2717\u2718\u25cf\u25aa\u25ab\u25e6\u2023\u2043\u25b8\u25b9ŁłĐđØøĦħŦŧı',
);

const isNativeWinAnsi = (cp: number): boolean =>
  cp === 0x0a || (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp);

function canNormalizeToWinAnsi(char: string): boolean {
  const cp = char.codePointAt(0);
  if (cp === undefined || ZERO_WIDTH.has(cp) || isNativeWinAnsi(cp)) return true;
  if (NORMALIZABLE.has(char) || cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true;
  const stripped = char.normalize('NFKD').replace(/\p{M}+/gu, '');
  if (!stripped) return false;
  for (const p of stripped) {
    const pCp = p.codePointAt(0);
    if (pCp === undefined || !isNativeWinAnsi(pCp)) return false;
  }
  return true;
}

export function detectUnsupportedResumeGlyphs(doc: ResumeDocument): readonly string[] {
  const { basics: b, sectionVisibility: v } = doc;
  const texts = [
    b.fullName,
    b.headline,
    b.location,
    b.email,
    b.phone,
    b.website,
    ...b.links.flatMap((l) => [l.label, l.url]),
    ...(v.summary ? [doc.summary] : []),
    ...(v.experience
      ? doc.experience.flatMap((e) => [e.role, e.company, e.location, e.dateRange, ...e.bullets])
      : []),
    ...(v.education
      ? doc.education.flatMap((e) => [e.institution, e.degree, e.dates, e.honors])
      : []),
    ...(v.skills ? doc.skills.flatMap((g) => [g.category, ...g.items]) : []),
    ...(v.projects
      ? doc.projects.flatMap((p) => [p.name, p.roleOrTech, p.dates, p.url, ...p.bullets])
      : []),
    ...(v.certifications
      ? doc.certifications.flatMap((c) => [c.name, c.issuer, c.date, c.url])
      : []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const seg of texts) {
    for (const ch of seg.normalize('NFC').replace(/\r\n?/g, '\n')) {
      if (!canNormalizeToWinAnsi(ch) && !seen.has(ch)) {
        seen.add(ch);
        out.push(ch);
      }
    }
  }
  return out;
}
