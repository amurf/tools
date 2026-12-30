import { describe, expect, it } from 'vite-plus/test';
import {
  RESUME_JSON_MAX_BYTES,
  RESUME_SCHEMA_VERSION,
  ResumeImportError,
  createBlankResume,
  createSampleResume,
  deriveResumeBasename,
  detectUnsupportedResumeGlyphs,
  normalizeSafeExternalUrl,
  parseResumeJson,
  serializeResumeJson,
} from './resume-schema.ts';

// Permanent golden fixture: native amrf/Tools .resume.json v1 export + unknown extra fields
const GOLDEN_TOOLS_V1_JSON = JSON.stringify({
  schemaVersion: 1,
  unknownTopLevelField: { preservedInFuture: true },
  basics: {
    name: 'Avery Morales',
    label: 'Senior Product Engineer',
    email: 'avery@example.com',
    phone: '+1 (555) 014-8820',
    url: 'https://avery.example.dev',
    summary: 'Builds fast, reliable local-first web software with a focus on accessibility.',
    location: {
      address: 'Seattle, WA',
      extraUnknownLocationKey: 'ignored-cleanly',
    },
    profiles: [
      { network: 'GitHub', url: 'https://github.com/avery-example', extra: 123 },
      { network: 'LinkedIn', url: 'https://linkedin.com/in/avery-example' },
    ],
  },
  work: [
    {
      name: 'Northwind Labs',
      position: 'Staff Frontend Engineer',
      location: 'Seattle, WA',
      dateRange: '2022 – Present',
      highlights: [
        'Cut initial page payload by 42% across 12 client-side web tools.',
        'Led accessibility and keyboard-navigation standards across the design system.',
      ],
      unknownWorkKey: 'tolerated',
    },
  ],
  education: [
    {
      institution: 'University of Washington',
      degree: 'B.S. in Computer Science',
      dateRange: '2014 – 2018',
      score: '3.9 GPA · Magna Cum Laude',
    },
  ],
  skills: [
    { name: 'Languages', keywords: ['TypeScript', 'Rust', 'SQL'] },
    { name: 'Systems', keywords: ['Web Workers', 'PWA', 'Accessibility'] },
  ],
  projects: [
    {
      name: 'LocalCalc',
      description: 'TypeScript · WebAssembly',
      dateRange: '2024',
      url: 'https://github.com/avery-example/localcalc',
      highlights: ['Zero-server spreadsheet formula engine running offline in browser tabs.'],
    },
  ],
  certificates: [
    {
      name: 'AWS Certified Solutions Architect',
      issuer: 'Amazon Web Services',
      date: '2023',
      url: 'https://aws.amazon.com/certification/',
    },
  ],
  meta: {
    toolsResume: {
      template: 'minimal',
      pageSize: 'a4',
      density: 'compact',
      sectionOrder: ['experience', 'summary', 'skills', 'education', 'projects', 'certifications'],
      sectionVisibility: {
        summary: true,
        experience: true,
        education: true,
        skills: true,
        projects: true,
        certifications: false,
      },
    },
  },
});

// Permanent golden fixture: open JSON Resume v1 standard document (no schemaVersion)
const GOLDEN_OPEN_JSON_RESUME_V1 = JSON.stringify({
  $schema: 'https://raw.githubusercontent.com/jsonresume/resume-schema/v1.0.0/schema.json',
  basics: {
    name: 'Samira Patel',
    label: 'Data Platform Engineer',
    email: 'samira@example.org',
    phone: '555-0199',
    website: 'samira.example.org',
    summary: 'Designs resilient batch and streaming pipelines.',
    location: {
      city: 'Toronto',
      region: 'ON',
      countryCode: 'CA',
    },
    profiles: [{ network: 'GitHub', username: 'samira', url: 'https://github.com/samira' }],
  },
  work: [
    {
      company: 'Maple Data Inc.',
      position: 'Senior Data Engineer',
      location: 'Toronto, ON',
      startDate: '2021-03',
      endDate: '2025-01',
      highlights: ['Reduced ETL compute cost by 35% through columnar partitioning.'],
    },
  ],
  education: [
    {
      institution: 'University of Waterloo',
      studyType: 'B.Math',
      area: 'Computer Science',
      startDate: '2016',
      endDate: '2020',
      score: '3.85',
    },
  ],
  skills: [{ name: 'Data', keywords: ['Python', 'PostgreSQL', 'dbt'] }],
  projects: [
    {
      name: 'ParquetView',
      roles: ['Creator'],
      startDate: '2023',
      endDate: '2024',
      url: 'https://example.org/parquetview',
      highlights: ['Browser-based Parquet schema inspector.'],
    },
  ],
  certificates: [
    {
      name: 'Databricks Data Engineer',
      issuer: 'Databricks',
      date: '2024-06',
    },
  ],
  // Unknown JSON Resume sections that must be tolerated cleanly
  awards: [{ title: 'Hackathon Winner', date: '2022' }],
  volunteer: [{ organization: 'Code Club' }],
});

function captureImportError(fn: () => unknown): ResumeImportError {
  try {
    fn();
  } catch (err) {
    if (err instanceof ResumeImportError) {
      return err;
    }
    throw err;
  }
  throw new Error('Expected ResumeImportError to be thrown');
}

describe('resume-schema portability and validation', () => {
  it('round-trips a native schemaVersion: 1 .resume.json export without data loss', () => {
    const sample = createSampleResume();
    const jsonText = serializeResumeJson(sample);
    const rawParsed: unknown = JSON.parse(jsonText);

    expect(rawParsed).toMatchObject({
      schemaVersion: RESUME_SCHEMA_VERSION,
      basics: {
        name: sample.basics.fullName,
        email: sample.basics.email,
      },
    });

    const roundTripped = parseResumeJson(jsonText);
    expect(roundTripped.schemaVersion).toBe(1);
    expect(roundTripped.template).toBe(sample.template);
    expect(roundTripped.pageSize).toBe(sample.pageSize);
    expect(roundTripped.density).toBe(sample.density);
    expect(roundTripped.sectionOrder).toEqual(sample.sectionOrder);
    expect(roundTripped.sectionVisibility).toEqual(sample.sectionVisibility);
    expect(roundTripped.basics.fullName).toBe(sample.basics.fullName);
    expect(roundTripped.basics.headline).toBe(sample.basics.headline);
    expect(roundTripped.basics.location).toBe(sample.basics.location);
    expect(roundTripped.basics.links.map(({ label, url }) => ({ label, url }))).toEqual(
      sample.basics.links.map(({ label, url }) => ({ label, url })),
    );
    expect(roundTripped.summary).toBe(sample.summary);
    expect(roundTripped.experience.map((e) => e.role)).toEqual(
      sample.experience.map((e) => e.role),
    );
    expect(roundTripped.experience[0]?.bullets).toEqual(sample.experience[0]?.bullets);
    expect(roundTripped.education.map((e) => e.institution)).toEqual(
      sample.education.map((e) => e.institution),
    );
    expect(roundTripped.skills.map((s) => s.category)).toEqual(
      sample.skills.map((s) => s.category),
    );
    expect(roundTripped.projects.map((p) => p.name)).toEqual(sample.projects.map((p) => p.name));
    expect(roundTripped.certifications.map((c) => c.name)).toEqual(
      sample.certifications.map((c) => c.name),
    );
  });

  it('imports the golden native schemaVersion: 1 fixture and tolerates unknown fields', () => {
    const doc = parseResumeJson(GOLDEN_TOOLS_V1_JSON);
    expect(doc.schemaVersion).toBe(1);
    expect(doc.template).toBe('minimal');
    expect(doc.pageSize).toBe('a4');
    expect(doc.density).toBe('compact');
    expect(doc.sectionOrder).toEqual([
      'experience',
      'summary',
      'skills',
      'education',
      'projects',
      'certifications',
    ]);
    expect(doc.sectionVisibility.certifications).toBe(false);
    expect(doc.basics.fullName).toBe('Avery Morales');
    expect(doc.basics.location).toBe('Seattle, WA');
    expect(doc.basics.links).toHaveLength(2);
    expect(doc.experience[0]?.company).toBe('Northwind Labs');
    expect(doc.experience[0]?.dateRange).toBe('2022 – Present');
    expect(doc.education[0]?.honors).toBe('3.9 GPA · Magna Cum Laude');
    expect(doc.projects[0]?.url).toBe('https://github.com/avery-example/localcalc');
  });

  it('preserves layout metadata when importing a legacy meta.suiteResume v1 JSON file', () => {
    const legacyJson = GOLDEN_TOOLS_V1_JSON.replace('"toolsResume"', '"suiteResume"');
    const doc = parseResumeJson(legacyJson);
    expect(doc.template).toBe('minimal');
    expect(doc.pageSize).toBe('a4');
    expect(doc.density).toBe('compact');
    expect(doc.sectionVisibility.certifications).toBe(false);
  });

  it('imports the golden open JSON Resume v1 fixture cleanly without schemaVersion', () => {
    const doc = parseResumeJson(GOLDEN_OPEN_JSON_RESUME_V1);
    expect(doc.schemaVersion).toBe(1);
    expect(doc.basics.fullName).toBe('Samira Patel');
    expect(doc.basics.location).toBe('Toronto, ON, CA');
    expect(doc.basics.website).toBe('samira.example.org');
    expect(doc.experience[0]?.company).toBe('Maple Data Inc.');
    expect(doc.experience[0]?.dateRange).toBe('2021-03 – 2025-01');
    expect(doc.education[0]?.degree).toBe('B.Math in Computer Science');
    expect(doc.education[0]?.dates).toBe('2016 – 2020');
    expect(doc.projects[0]?.roleOrTech).toBe('Creator');
    expect(doc.projects[0]?.dates).toBe('2023 – 2024');
    expect(doc.certifications[0]?.issuer).toBe('Databricks');
  });

  it('rejects malformed JSON, > 1 MB files, unsupported schema versions, and invalid schemas cleanly', () => {
    expect(() => parseResumeJson('{ not json')).toThrow(ResumeImportError);

    expect(captureImportError(() => parseResumeJson('{ not json')).code).toBe('INVALID_JSON');
    expect(captureImportError(() => parseResumeJson('{}', RESUME_JSON_MAX_BYTES + 1)).code).toBe(
      'FILE_TOO_LARGE',
    );
    expect(
      captureImportError(() =>
        parseResumeJson(JSON.stringify({ schemaVersion: 99, basics: { name: 'Future' } })),
      ).code,
    ).toBe('UNSUPPORTED_SCHEMA_VERSION');
    expect(
      captureImportError(() => parseResumeJson(JSON.stringify({ unrelated: true }))).code,
    ).toBe('INVALID_SCHEMA');
    expect(
      captureImportError(() =>
        parseResumeJson(JSON.stringify({ schemaVersion: 1, work: 'not-an-array' })),
      ).code,
    ).toBe('INVALID_SCHEMA');
  });

  it('detects genuinely unsupported non-Latin glyphs while ignoring WinAnsi punctuation and extended Latin', () => {
    const doc = createBlankResume();
    const withWinAnsi = {
      ...doc,
      basics: { ...doc.basics, fullName: 'Renée Łukasz — “Lead” • č' },
      summary: 'Improved latency by 30% → saved $50k; bullets: ● ▪ ◦.',
    };
    expect(detectUnsupportedResumeGlyphs(withWinAnsi)).toEqual([]);

    const withNonLatin = {
      ...withWinAnsi,
      summary: 'Tokyo 東京 office and 🚀 launch.',
    };
    expect(detectUnsupportedResumeGlyphs(withNonLatin)).toEqual(['東', '京', '🚀']);
  });

  it('derives clean download filenames and validates safe external URLs', () => {
    expect(deriveResumeBasename('Avery Morales')).toBe('avery-morales-resume');
    expect(deriveResumeBasename('   ')).toBe('resume');
    expect(normalizeSafeExternalUrl('https://example.com/cv')).toBe('https://example.com/cv');
    expect(normalizeSafeExternalUrl('github.com/avery')).toBe('https://github.com/avery');
    expect(normalizeSafeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeSafeExternalUrl('data:text/html,hi')).toBeNull();
  });
});
