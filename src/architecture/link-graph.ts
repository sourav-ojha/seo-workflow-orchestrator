import type { LinkGraphReport, PageNode } from './types.js';

export * from './types.js';

/**
 * Extracts and normalizes same-origin internal links from HTML content.
 */
export function extractInternalLinks(html: string, pageUrl: string, origin: string): string[] {
  const normalizedOrigin = new URL(origin).origin;
  const foundLinks = new Set<string>();

  // Match all <a ... href="..." ...> tags
  const anchorRegex = /<a\s+[^>]*?href\s*=\s*(["'])(.*?)\1/gis;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = match[2]?.trim();
    if (!rawHref) continue;

    // Filter out pseudo-protocols, anchors, and scripts
    if (
      rawHref.startsWith('#') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:') ||
      rawHref.startsWith('javascript:') ||
      rawHref.startsWith('data:')
    ) {
      continue;
    }

    try {
      const resolved = new URL(rawHref, pageUrl);

      // Verify same origin
      if (resolved.origin !== normalizedOrigin) {
        continue;
      }

      // Strip hash and search parameters for internal page canonical link mapping
      const cleanUrl = `${resolved.origin}${resolved.pathname}`;
      foundLinks.add(cleanUrl);
    } catch {
      // Ignore unparseable URLs
    }
  }

  return Array.from(foundLinks);
}

/**
 * Builds a directed link graph from a map of page URL -> outlink URLs.
 * Calculates inlink counts, outlink counts, BFS click depths from origin, and orphan pages.
 */
export function buildLinkGraph(
  pageOutlinks: Map<string, string[]>,
  origin: string
): LinkGraphReport {
  const rootOrigin = new URL(origin).origin;
  const canonicalRootUrl = `${rootOrigin}/`;

  // Collect all known unique pages in scope
  const allPages = new Set<string>(pageOutlinks.keys());

  // Also include any internal target that was linked to
  for (const outlinks of pageOutlinks.values()) {
    for (const target of outlinks) {
      allPages.add(target);
    }
  }

  const nodes: Record<string, PageNode> = {};
  for (const url of allPages) {
    nodes[url] = {
      url,
      inlinks: [],
      outlinks: pageOutlinks.get(url) ?? [],
      inlinkCount: 0,
      outlinkCount: (pageOutlinks.get(url) ?? []).length,
      clickDepth: null,
      isOrphan: false,
    };
  }

  // Populate inlinks
  for (const [sourceUrl, outlinks] of pageOutlinks.entries()) {
    for (const targetUrl of outlinks) {
      if (nodes[targetUrl] && !nodes[targetUrl].inlinks.includes(sourceUrl)) {
        nodes[targetUrl].inlinks.push(sourceUrl);
      }
    }
  }

  // Update inlink counts
  for (const node of Object.values(nodes)) {
    node.inlinkCount = node.inlinks.length;
  }

  // Calculate BFS click depth starting from root
  // Try canonicalRootUrl or rootOrigin if present in nodes
  const rootKey = nodes[canonicalRootUrl]
    ? canonicalRootUrl
    : nodes[rootOrigin]
    ? rootOrigin
    : Object.keys(nodes).find((u) => new URL(u).pathname === '/');

  let maxClickDepth = 0;

  if (rootKey && nodes[rootKey]) {
    nodes[rootKey].clickDepth = 0;
    const queue: Array<{ url: string; depth: number }> = [{ url: rootKey, depth: 0 }];
    const visited = new Set<string>([rootKey]);

    while (queue.length > 0) {
      const { url, depth } = queue.shift()!;
      if (depth > maxClickDepth) maxClickDepth = depth;

      const outlinks = nodes[url]?.outlinks ?? [];
      for (const nextUrl of outlinks) {
        if (!visited.has(nextUrl) && nodes[nextUrl]) {
          visited.add(nextUrl);
          nodes[nextUrl].clickDepth = depth + 1;
          queue.push({ url: nextUrl, depth: depth + 1 });
        }
      }
    }
  }

  // Determine orphan pages
  // An orphan is a page that has 0 inlinks and is NOT the root page, or is unreachable from root
  const orphanPages: string[] = [];
  for (const [url, node] of Object.entries(nodes)) {
    if (url === rootKey) {
      node.isOrphan = false;
      continue;
    }

    if (node.inlinkCount === 0 || node.clickDepth === null) {
      node.isOrphan = true;
      orphanPages.push(url);
    } else {
      node.isOrphan = false;
    }
  }

  return {
    totalPages: Object.keys(nodes).length,
    orphanPages,
    maxClickDepth,
    nodes,
  };
}
