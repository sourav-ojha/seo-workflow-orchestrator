export interface PageNode {
  url: string;
  inlinks: string[];
  outlinks: string[];
  inlinkCount: number;
  outlinkCount: number;
  clickDepth: number | null;
  isOrphan: boolean;
}

export interface LinkGraphReport {
  totalPages: number;
  orphanPages: string[];
  maxClickDepth: number;
  nodes: Record<string, PageNode>;
}
