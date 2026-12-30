export const RESUME_SCHEMA_VERSION = 1 as const;
export const RESUME_JSON_MAX_BYTES = 1024 * 1024; // 1 MB hard cap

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

export function nextResumeItemId(prefix = 'item'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createDefaultSectionVisibility(): ResumeSectionVisibility {
  return {
    summary: true,
    experience: true,
    education: true,
    skills: true,
    projects: true,
    certifications: true,
  };
}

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
  return {
    schemaVersion: RESUME_SCHEMA_VERSION,
    template: 'classic',
    pageSize: 'letter',
    density: 'standard',
    sectionOrder: [...RESUME_SECTION_KEYS],
    sectionVisibility: createDefaultSectionVisibility(),
    basics: {
      fullName: 'Jordan Ellis',
      headline: 'Senior Software Engineer',
      location: 'Portland, OR',
      email: 'jordan.ellis@example.com',
      phone: '+1 (555) 018-4200',
      website: 'https://jordanellis.example.dev',
      links: [
        { id: nextResumeItemId('link'), label: 'GitHub', url: 'https://github.com/jordan-ellis' },
        {
          id: nextResumeItemId('link'),
          label: 'LinkedIn',
          url: 'https://linkedin.com/in/jordan-ellis',
        },
      ],
    },
    summary:
      'Product-focused software engineer with 7+ years of experience designing fast, accessible web applications and resilient local-first developer tools. Passionate about clean architecture, measurable performance, and pragmatic cross-functional delivery.',
    experience: [
      {
        id: nextResumeItemId('exp'),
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
        id: nextResumeItemId('exp'),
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
        id: nextResumeItemId('edu'),
        institution: 'Oregon State University',
        degree: 'B.S. in Computer Science',
        dates: '2015 – 2019',
        honors: 'GPA 3.85 · Dean’s List',
      },
    ],
    skills: [
      {
        id: nextResumeItemId('skill'),
        category: 'Languages',
        items: ['TypeScript', 'JavaScript', 'Python', 'SQL', 'HTML/CSS'],
      },
      {
        id: nextResumeItemId('skill'),
        category: 'Frameworks & Platforms',
        items: ['Vue 3', 'Node.js', 'Vite', 'Web Workers', 'Playwright', 'PostgreSQL'],
      },
    ],
    projects: [
      {
        id: nextResumeItemId('proj'),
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
        id: nextResumeItemId('cert'),
        name: 'Certified Web Accessibility Specialist (WAS)',
        issuer: 'IAAP',
        date: '2023',
        url: 'https://www.accessibilityassociation.org/',
      },
    ],
  };
}

export function isResumeEmpty(doc: ResumeDocument): boolean {
  const b = doc.basics;
  return (
    !b.fullName.trim() &&
    !b.headline.trim() &&
    !b.location.trim() &&
    !b.email.trim() &&
    !b.phone.trim() &&
    !b.website.trim() &&
    b.links.length === 0 &&
    !doc.summary.trim() &&
    doc.experience.length === 0 &&
    doc.education.length === 0 &&
    doc.skills.length === 0 &&
    doc.projects.length === 0 &&
    doc.certifications.length === 0
  );
}

/**
 * Serializes a ResumeDocument into a permanent schemaVersion: 1 JSON Resume v1 compatible file.
 */
export function serializeResumeJson(doc: ResumeDocument): string {
  const payload = {
    schemaVersion: RESUME_SCHEMA_VERSION,
    basics: {
      name: doc.basics.fullName,
      label: doc.basics.headline,
      email: doc.basics.email,
      phone: doc.basics.phone,
      url: doc.basics.website,
      summary: doc.summary,
      location: {
        address: doc.basics.location,
      },
      profiles: doc.basics.links.map((link) => ({
        network: link.label,
        url: link.url,
      })),
    },
    work: doc.experience.map((item) => ({
      name: item.company,
      position: item.role,
      location: item.location,
      dateRange: item.dateRange,
      highlights: [...item.bullets],
    })),
    education: doc.education.map((item) => ({
      institution: item.institution,
      degree: item.degree,
      dateRange: item.dates,
      score: item.honors,
    })),
    skills: doc.skills.map((group) => ({
      name: group.category,
      keywords: [...group.items],
    })),
    projects: doc.projects.map((item) => ({
      name: item.name,
      description: item.roleOrTech,
      dateRange: item.dates,
      url: item.url,
      highlights: [...item.bullets],
    })),
    certificates: doc.certifications.map((item) => ({
      name: item.name,
      issuer: item.issuer,
      date: item.date,
      url: item.url,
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
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(obj: Record<string, unknown>, key: string, maxLen = 4000): string {
  const val = obj[key];
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') {
    throw new ResumeImportError('INVALID_SCHEMA', `Expected "${key}" to be a string.`);
  }
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function readOptionalStringArray(
  obj: Record<string, unknown>,
  key: string,
  maxItems = 50,
  maxLen = 1000,
): string[] {
  const val = obj[key];
  if (val === undefined || val === null) return [];
  if (!Array.isArray(val)) {
    throw new ResumeImportError('INVALID_SCHEMA', `Expected "${key}" to be an array.`);
  }
  const out: string[] = [];
  for (const entry of val.slice(0, maxItems)) {
    if (typeof entry !== 'string') {
      throw new ResumeImportError('INVALID_SCHEMA', `Expected items in "${key}" to be strings.`);
    }
    out.push(entry.length > maxLen ? entry.slice(0, maxLen) : entry);
  }
  return out;
}

function formatDateSpan(startDate: string, endDate: string): string {
  const s = startDate.trim();
  const e = endDate.trim();
  if (s && e) return `${s} – ${e}`;
  if (s) return `${s} – Present`;
  return e;
}

function parseLocationField(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'string') return raw.slice(0, 300);
  if (!isRecord(raw)) {
    throw new ResumeImportError(
      'INVALID_SCHEMA',
      'Expected "basics.location" to be a string or object.',
    );
  }
  const address = readOptionalString(raw, 'address', 300).trim();
  if (address) return address;
  const parts = [
    readOptionalString(raw, 'city', 120).trim(),
    readOptionalString(raw, 'region', 120).trim(),
    readOptionalString(raw, 'countryCode', 40).trim(),
  ].filter(Boolean);
  return parts.join(', ');
}

function parseTemplate(raw: unknown): ResumeTemplateId {
  if (raw === 'classic' || raw === 'minimal' || raw === 'compact') return raw;
  return 'classic';
}

function parsePageSize(raw: unknown): ResumePageSize {
  if (raw === 'letter' || raw === 'a4') return raw;
  return 'letter';
}

function parseDensity(raw: unknown): ResumeDensity {
  if (raw === 'compact' || raw === 'standard' || raw === 'relaxed') return raw;
  return 'standard';
}

function isSectionKey(value: unknown): value is ResumeSectionKey {
  return typeof value === 'string' && (RESUME_SECTION_KEYS as readonly string[]).includes(value);
}

function parseSectionOrder(raw: unknown): ResumeSectionKey[] {
  const order: ResumeSectionKey[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isSectionKey(item) && !order.includes(item)) {
        order.push(item);
      }
    }
  }
  for (const key of RESUME_SECTION_KEYS) {
    if (!order.includes(key)) {
      order.push(key);
    }
  }
  return order;
}

function parseSectionVisibility(raw: unknown): ResumeSectionVisibility {
  const defaults = createDefaultSectionVisibility();
  if (!isRecord(raw)) return defaults;
  return {
    summary: typeof raw.summary === 'boolean' ? raw.summary : defaults.summary,
    experience: typeof raw.experience === 'boolean' ? raw.experience : defaults.experience,
    education: typeof raw.education === 'boolean' ? raw.education : defaults.education,
    skills: typeof raw.skills === 'boolean' ? raw.skills : defaults.skills,
    projects: typeof raw.projects === 'boolean' ? raw.projects : defaults.projects,
    certifications:
      typeof raw.certifications === 'boolean' ? raw.certifications : defaults.certifications,
  };
}

function readOptionalObjectArray(
  root: Record<string, unknown>,
  key: string,
  maxItems = 60,
): Record<string, unknown>[] {
  const raw = root[key];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new ResumeImportError('INVALID_SCHEMA', `Expected "${key}" to be an array.`);
  }
  const items: Record<string, unknown>[] = [];
  for (const entry of raw.slice(0, maxItems)) {
    if (!isRecord(entry)) {
      throw new ResumeImportError(
        'INVALID_SCHEMA',
        `Expected each entry in "${key}" to be an object.`,
      );
    }
    items.push(entry);
  }
  return items;
}

const RECOGNIZED_TOP_LEVEL_KEYS = [
  'basics',
  'work',
  'education',
  'skills',
  'projects',
  'certificates',
] as const;

/**
 * Validates and imports a native schemaVersion: 1 `.resume.json` or open JSON Resume v1 document.
 * Unknown extra fields are tolerated cleanly; malformed JSON, unsupported versions, and > 1 MB
 * payloads throw `ResumeImportError`.
 */
export function parseResumeJson(rawText: string, byteLength?: number): ResumeDocument {
  const actualBytes = byteLength ?? new TextEncoder().encode(rawText).byteLength;
  if (actualBytes > RESUME_JSON_MAX_BYTES) {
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

  if (!isRecord(parsed)) {
    throw new ResumeImportError('INVALID_SCHEMA', 'Resume JSON root must be an object.');
  }

  if (parsed.schemaVersion !== undefined) {
    if (parsed.schemaVersion !== RESUME_SCHEMA_VERSION) {
      throw new ResumeImportError(
        'UNSUPPORTED_SCHEMA_VERSION',
        `Unsupported resume schemaVersion: ${JSON.stringify(parsed.schemaVersion)}.`,
      );
    }
  } else {
    const hasRecognizedKey = RECOGNIZED_TOP_LEVEL_KEYS.some((key) => parsed[key] !== undefined);
    if (!hasRecognizedKey) {
      throw new ResumeImportError(
        'INVALID_SCHEMA',
        'JSON does not match .resume.json (schemaVersion 1) or JSON Resume format.',
      );
    }
  }

  if (parsed.basics !== undefined && parsed.basics !== null && !isRecord(parsed.basics)) {
    throw new ResumeImportError('INVALID_SCHEMA', 'Expected "basics" to be an object.');
  }
  const basicsObj = isRecord(parsed.basics) ? parsed.basics : {};

  const profilesRaw = readOptionalObjectArray(basicsObj, 'profiles', 20);
  const links: ResumeLink[] = profilesRaw.map((profile) => ({
    id: nextResumeItemId('link'),
    label:
      readOptionalString(profile, 'network', 120) ||
      readOptionalString(profile, 'label', 120) ||
      readOptionalString(profile, 'username', 120),
    url: readOptionalString(profile, 'url', 500),
  }));

  const basics: ResumeBasics = {
    fullName:
      readOptionalString(basicsObj, 'name', 200) || readOptionalString(basicsObj, 'fullName', 200),
    headline:
      readOptionalString(basicsObj, 'label', 240) || readOptionalString(basicsObj, 'headline', 240),
    location: parseLocationField(basicsObj.location),
    email: readOptionalString(basicsObj, 'email', 240),
    phone: readOptionalString(basicsObj, 'phone', 100),
    website:
      readOptionalString(basicsObj, 'url', 500) || readOptionalString(basicsObj, 'website', 500),
    links,
  };

  const summary =
    readOptionalString(basicsObj, 'summary', 4000) || readOptionalString(parsed, 'summary', 4000);

  const workRaw = readOptionalObjectArray(parsed, 'work');
  const experience: ResumeExperienceItem[] = workRaw.map((entry) => {
    const explicitDates = readOptionalString(entry, 'dateRange', 120);
    const dateRange =
      explicitDates ||
      formatDateSpan(
        readOptionalString(entry, 'startDate', 60),
        readOptionalString(entry, 'endDate', 60),
      );
    const highlights = readOptionalStringArray(entry, 'highlights');
    const summaryFallback = readOptionalString(entry, 'summary', 1000).trim();
    const bullets = highlights.length > 0 ? highlights : summaryFallback ? [summaryFallback] : [];
    return {
      id: nextResumeItemId('exp'),
      role: readOptionalString(entry, 'position', 200) || readOptionalString(entry, 'role', 200),
      company: readOptionalString(entry, 'name', 200) || readOptionalString(entry, 'company', 200),
      location: readOptionalString(entry, 'location', 200),
      dateRange,
      bullets,
    };
  });

  const educationRaw = readOptionalObjectArray(parsed, 'education');
  const education: ResumeEducationItem[] = educationRaw.map((entry) => {
    const explicitDegree = readOptionalString(entry, 'degree', 240);
    const studyType = readOptionalString(entry, 'studyType', 120).trim();
    const area = readOptionalString(entry, 'area', 160).trim();
    const degree =
      explicitDegree || (studyType && area ? `${studyType} in ${area}` : studyType || area);
    const explicitDates =
      readOptionalString(entry, 'dateRange', 120) || readOptionalString(entry, 'dates', 120);
    const dates =
      explicitDates ||
      formatDateSpan(
        readOptionalString(entry, 'startDate', 60),
        readOptionalString(entry, 'endDate', 60),
      );
    return {
      id: nextResumeItemId('edu'),
      institution: readOptionalString(entry, 'institution', 240),
      degree,
      dates,
      honors: readOptionalString(entry, 'score', 200) || readOptionalString(entry, 'honors', 200),
    };
  });

  const skillsRaw = readOptionalObjectArray(parsed, 'skills');
  const skills: ResumeSkillGroup[] = skillsRaw.map((entry) => ({
    id: nextResumeItemId('skill'),
    category: readOptionalString(entry, 'name', 160) || readOptionalString(entry, 'category', 160),
    items: readOptionalStringArray(entry, 'keywords'),
  }));

  const projectsRaw = readOptionalObjectArray(parsed, 'projects');
  const projects: ResumeProjectItem[] = projectsRaw.map((entry) => {
    const roles = readOptionalStringArray(entry, 'roles', 10, 120);
    const keywords = readOptionalStringArray(entry, 'keywords', 15, 120);
    const description = readOptionalString(entry, 'description', 300);
    const roleOrTech = description || roles.join(', ') || keywords.join(' · ');
    const explicitDates =
      readOptionalString(entry, 'dateRange', 120) || readOptionalString(entry, 'dates', 120);
    const dates =
      explicitDates ||
      formatDateSpan(
        readOptionalString(entry, 'startDate', 60),
        readOptionalString(entry, 'endDate', 60),
      );
    return {
      id: nextResumeItemId('proj'),
      name: readOptionalString(entry, 'name', 200),
      roleOrTech,
      dates,
      url: readOptionalString(entry, 'url', 500),
      bullets: readOptionalStringArray(entry, 'highlights'),
    };
  });

  const certsRaw = readOptionalObjectArray(parsed, 'certificates');
  const certifications: ResumeCertificationItem[] = certsRaw.map((entry) => ({
    id: nextResumeItemId('cert'),
    name: readOptionalString(entry, 'name', 200),
    issuer: readOptionalString(entry, 'issuer', 200),
    date: readOptionalString(entry, 'date', 100),
    url: readOptionalString(entry, 'url', 500),
  }));

  const metaObj = isRecord(parsed.meta) ? parsed.meta : {};
  const toolsMeta = isRecord(metaObj.toolsResume)
    ? metaObj.toolsResume
    : isRecord(metaObj.suiteResume)
      ? metaObj.suiteResume
      : {};

  return {
    schemaVersion: RESUME_SCHEMA_VERSION,
    template: parseTemplate(toolsMeta.template),
    pageSize: parsePageSize(toolsMeta.pageSize),
    density: parseDensity(toolsMeta.density),
    sectionOrder: parseSectionOrder(toolsMeta.sectionOrder),
    sectionVisibility: parseSectionVisibility(toolsMeta.sectionVisibility),
    basics,
    summary,
    experience,
    education,
    skills,
    projects,
    certifications,
  };
}

/**
 * Derives a clean filename stem (without extension) from the candidate's full name.
 */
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

/**
 * Validates and normalizes an external HTTP(S) URL for safe clickable links in preview and PDF.
 */
export function normalizeSafeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:javascript|data|vbscript|file):/i.test(trimmed)) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Pre-normalizes common pasted Unicode bullet characters from Word/Google Docs into WinAnsi `•`
 * before handing off to `@tools/engine-pdf`'s `normalizeWinAnsiText`.
 */
export function preNormalizePastedBullets(text: string): string {
  return text.replace(/[\u25cf\u25aa\u25ab\u25e6\u2023\u2043\u25b8\u25b9]/g, '\u2022');
}

// Mirrors `@tools/engine-pdf` WinAnsi encodability so the editor can warn synchronously
// without eagerly importing `@tools/engine-pdf` / `@cantoo/pdf-lib`.
const WINANSI_EXTRA_CODEPOINTS = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

const ZERO_WIDTH_CODEPOINTS = new Set<number>([0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);

const NORMALIZABLE_PUNCT_AND_LATIN = new Set<string>([
  '\t',
  '\u2000',
  '\u2001',
  '\u2002',
  '\u2003',
  '\u2004',
  '\u2005',
  '\u2006',
  '\u2007',
  '\u2008',
  '\u2009',
  '\u200a',
  '\u202f',
  '\u205f',
  '\u3000',
  '\u2010',
  '\u2011',
  '\u2012',
  '\u2212',
  '\u2044',
  '\u2032',
  '\u2033',
  '\u2190',
  '\u2192',
  '\u2194',
  '\u2264',
  '\u2265',
  '\u2260',
  '\u2248',
  '\u2713',
  '\u2714',
  '\u2611',
  '\u2610',
  '\u2717',
  '\u2718',
  '\u25cf',
  '\u25aa',
  '\u25ab',
  '\u25e6',
  '\u2023',
  '\u2043',
  '\u25b8',
  '\u25b9',
  'Ł',
  'ł',
  'Đ',
  'đ',
  'Ø',
  'ø',
  'Ħ',
  'ħ',
  'Ŧ',
  'ŧ',
  'ı',
]);

function isNativeWinAnsi(cp: number): boolean {
  if (cp === 0x0a) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA_CODEPOINTS.has(cp);
}

function canNormalizeToWinAnsi(char: string): boolean {
  const cp = char.codePointAt(0);
  if (cp === undefined) return true;
  if (ZERO_WIDTH_CODEPOINTS.has(cp) || isNativeWinAnsi(cp)) return true;
  if (NORMALIZABLE_PUNCT_AND_LATIN.has(char)) return true;
  if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return true;
  const stripped = char.normalize('NFKD').replace(/\p{M}+/gu, '');
  if (stripped.length === 0) return false;
  for (const part of stripped) {
    const partCp = part.codePointAt(0);
    if (partCp === undefined || !isNativeWinAnsi(partCp)) {
      return false;
    }
  }
  return true;
}

/**
 * Collects distinct non-Latin or emoji glyphs across visible resume fields that cannot be
 * represented cleanly in standard PDF-14 WinAnsi fonts (so the UI can display a calm inline note).
 */
export function detectUnsupportedResumeGlyphs(doc: ResumeDocument): readonly string[] {
  const texts: string[] = [
    doc.basics.fullName,
    doc.basics.headline,
    doc.basics.location,
    doc.basics.email,
    doc.basics.phone,
    doc.basics.website,
    ...doc.basics.links.flatMap((l) => [l.label, l.url]),
  ];

  if (doc.sectionVisibility.summary) {
    texts.push(doc.summary);
  }
  if (doc.sectionVisibility.experience) {
    for (const item of doc.experience) {
      texts.push(item.role, item.company, item.location, item.dateRange, ...item.bullets);
    }
  }
  if (doc.sectionVisibility.education) {
    for (const item of doc.education) {
      texts.push(item.institution, item.degree, item.dates, item.honors);
    }
  }
  if (doc.sectionVisibility.skills) {
    for (const group of doc.skills) {
      texts.push(group.category, ...group.items);
    }
  }
  if (doc.sectionVisibility.projects) {
    for (const item of doc.projects) {
      texts.push(item.name, item.roleOrTech, item.dates, item.url, ...item.bullets);
    }
  }
  if (doc.sectionVisibility.certifications) {
    for (const item of doc.certifications) {
      texts.push(item.name, item.issuer, item.date, item.url);
    }
  }

  const seen = new Set<string>();
  const unsupported: string[] = [];
  for (const segment of texts) {
    const normalized = segment.normalize('NFC').replace(/\r\n?/g, '\n');
    for (const char of normalized) {
      if (!canNormalizeToWinAnsi(char) && !seen.has(char)) {
        seen.add(char);
        unsupported.push(char);
      }
    }
  }
  return unsupported;
}
