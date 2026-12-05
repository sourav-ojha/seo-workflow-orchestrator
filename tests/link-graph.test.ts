import { describe, expect, it } from 'vitest';
import {
  extractInternalLinks,
  buildLinkGraph,
  type PageNode,
} from '../src/architecture/link-graph.js';

describe('extractInternalLinks', () => {
  const origin = 'https://vulncon.in';
  const pageUrl = 'https://vulncon.in/events/vulncon2027';

  it('extracts relative, root-relative, and absolute same-origin links while stripping hashes and params', () => {
    const html = `
      <html>
        <body>
          <a href="/about">About</a>
          <a href="/register?src=banner#form">Register</a>
          <a href="../code-of-conduct">Code of Conduct</a>
          <a href="https://vulncon.in/team">Team</a>
          <a href="https://twitter.com/vulncon">External Twitter</a>
          <a href="mailto:info@vulncon.in">Mailto</a>
          <a href="tel:+123456789">Phone</a>
          <a href="#schedule">Jump Anchor</a>
          <a href="javascript:void(0)">JS Void</a>
        </body>
      </html>
    `;

    const links = extractInternalLinks(html, pageUrl, origin);

    expect(links).toContain('https://vulncon.in/about');
    expect(links).toContain('https://vulncon.in/register');
    expect(links).toContain('https://vulncon.in/code-of-conduct');
    expect(links).toContain('https://vulncon.in/team');

    // Should NOT contain external, mailto, tel, or fragment-only
    expect(links).not.toContain('https://twitter.com/vulncon');
    expect(links).not.toContain('mailto:info@vulncon.in');
    expect(links).not.toContain('tel:+123456789');
    expect(links).not.toContain('#schedule');
  });

  it('deduplicates multiple links pointing to the same destination', () => {
    const html = `
      <nav>
        <a href="/">Home</a>
        <a href="/about">About Us</a>
      </nav>
      <footer>
        <a href="/">Home</a>
        <a href="/about#team">About Us Anchor</a>
      </footer>
    `;

    const links = extractInternalLinks(html, 'https://vulncon.in/', origin);
    expect(links.filter((l) => l === 'https://vulncon.in/about')).toHaveLength(1);
  });
});

describe('buildLinkGraph', () => {
  const origin = 'https://vulncon.in';

  it('calculates inlinks, outlinks, click depth, and identifies orphan pages correctly', () => {
    // Simulated crawl map of page -> outlinks
    const linkMap = new Map<string, string[]>([
      ['https://vulncon.in/', ['https://vulncon.in/about', 'https://vulncon.in/events']],
      ['https://vulncon.in/about', ['https://vulncon.in/', 'https://vulncon.in/team']],
      ['https://vulncon.in/events', ['https://vulncon.in/events/2027']],
      ['https://vulncon.in/events/2027', ['https://vulncon.in/']],
      ['https://vulncon.in/team', ['https://vulncon.in/about']],
      // Orphan page in sitemap: nothing links to it
      ['https://vulncon.in/hidden-promo', []],
    ]);

    const graph = buildLinkGraph(linkMap, origin);

    expect(graph.totalPages).toBe(6);
    expect(graph.orphanPages).toContain('https://vulncon.in/hidden-promo');
    expect(graph.orphanPages).not.toContain('https://vulncon.in/about');

    // Check homepage node
    const homeNode = graph.nodes['https://vulncon.in/']!;
    expect(homeNode.clickDepth).toBe(0);
    expect(homeNode.isOrphan).toBe(false);
    expect(homeNode.inlinkCount).toBe(2); // linked from about and events/2027

    // Check depth calculation (BFS)
    const aboutNode = graph.nodes['https://vulncon.in/about']!;
    expect(aboutNode.clickDepth).toBe(1);

    const teamNode = graph.nodes['https://vulncon.in/team']!;
    expect(teamNode.clickDepth).toBe(2); // home (0) -> about (1) -> team (2)

    const event2027Node = graph.nodes['https://vulncon.in/events/2027']!;
    expect(event2027Node.clickDepth).toBe(2); // home (0) -> events (1) -> events/2027 (2)

    // Check orphan node
    const orphanNode = graph.nodes['https://vulncon.in/hidden-promo']!;
    expect(orphanNode.inlinkCount).toBe(0);
    expect(orphanNode.isOrphan).toBe(true);
    expect(orphanNode.clickDepth).toBeNull();
  });
});
