function globRegex(glob: string): RegExp {
  let source = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index]!;
    if (char === '*' && glob[index + 1] === '*') { source += '.*'; index++; }
    else if (char === '*') source += '[^/]*';
    else source += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

export function applyUrlFilters(urls: string[], includes: string[], excludes: string[]): string[] {
  const includeMatchers = includes.map(globRegex);
  const excludeMatchers = excludes.map(globRegex);
  return urls.filter((value) => {
    const path = new URL(value).pathname;
    return (!includeMatchers.length || includeMatchers.some((matcher) => matcher.test(path)))
      && !excludeMatchers.some((matcher) => matcher.test(path));
  });
}
