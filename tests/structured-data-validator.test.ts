import { describe, expect, it } from 'vitest';
import {
  validateStructuredDataAndSocial,
  type StructuredDataValidationResult,
} from '../src/technical/structured-data-validator.js';

describe('StructuredDataValidator', () => {
  const vulnconEventHtml = `
    <!DOCTYPE html>
    <html>
      <head>
        <title>VULNCON 2027 Conference</title>
        <meta property="og:title" content="VULNCON 2027" />
        <meta property="og:description" content="Cybersecurity conference in Bangalore" />
        <meta property="og:image" content="https://vulncon.in/logo.png" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Event",
            "name": "VULNCON 2027",
            "startDate": "2027-02-15T09:00:00+05:30",
            "endDate": "2027-02-16T18:00:00+05:30",
            "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
            "location": {
              "@type": "Place",
              "name": "Bangalore International Centre"
            }
          }
        </script>
      </head>
      <body><h1>VULNCON 2027</h1></body>
    </html>
  `;

  it('detects and validates standard Schema.org Event and OpenGraph tags', () => {
    const result = validateStructuredDataAndSocial(vulnconEventHtml, 'https://vulncon.in/events/vulncon2027');

    expect(result.schemas).toHaveLength(1);
    expect(result.schemas[0]!.type).toBe('Event');
    expect(result.schemas[0]!.valid).toBe(true);

    expect(result.openGraph.title).toBe('VULNCON 2027');
    expect(result.openGraph.image).toBe('https://vulncon.in/logo.png');
    expect(result.openGraph.missingFields).toHaveLength(0);

    // No warning or error findings for properly formed event
    expect(result.findings).toHaveLength(0);
  });

  it('flags malformed JSON inside ld+json as critical/warning finding', () => {
    const brokenJsonHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            { "name": "Broken JSON", "unclosed": 
          </script>
        </head>
      </html>
    `;

    const result = validateStructuredDataAndSocial(brokenJsonHtml, 'https://vulncon.in/broken');
    expect(result.schemas).toHaveLength(0);
    expect(result.findings.some((f) => f.ruleId === 'seo.schema_malformed')).toBe(true);
  });

  it('flags missing required Schema.org fields (e.g. Event missing startDate)', () => {
    const invalidEventHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Event",
              "name": "No Start Date Event"
            }
          </script>
        </head>
      </html>
    `;

    const result = validateStructuredDataAndSocial(invalidEventHtml, 'https://vulncon.in/invalid-event');
    expect(result.schemas[0]!.valid).toBe(false);
    expect(result.findings.some((f) => f.ruleId === 'seo.schema_missing_required')).toBe(true);
  });

  it('detects missing og:image as an info/warning finding', () => {
    const missingOgImageHtml = `
      <html>
        <head>
          <meta property="og:title" content="Title Without Image" />
          <meta property="og:description" content="Some description" />
        </head>
      </html>
    `;

    const result = validateStructuredDataAndSocial(missingOgImageHtml, 'https://sizetune.com/tools');
    expect(result.openGraph.missingFields).toContain('og:image');
    expect(result.findings.some((f) => f.ruleId === 'seo.og_image_missing')).toBe(true);
  });

  it('parses Schema.org graph arrays (@graph)', () => {
    const graphArrayHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@graph": [
                { "@type": "Organization", "name": "Vulncon", "url": "https://vulncon.in" },
                { "@type": "WebApplication", "name": "Tool", "url": "https://vulncon.in/tool" }
              ]
            }
          </script>
        </head>
      </html>
    `;

    const result = validateStructuredDataAndSocial(graphArrayHtml, 'https://vulncon.in/');
    expect(result.schemas).toHaveLength(2);
    expect(result.schemas.map((s) => s.type)).toEqual(['Organization', 'WebApplication']);
  });
});
