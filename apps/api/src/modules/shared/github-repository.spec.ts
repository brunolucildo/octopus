import { parseGithubRepository } from './github-repository.js';

describe('parseGithubRepository', () => {
  it.each(['brunolucildo/multi-agents', 'a/b', 'Org.x_y/repo-1.2', '  a/b  '])('aceita %s', (value) => {
    expect(parseGithubRepository(value)).toBe(value.trim());
  });

  it.each([undefined, '', 'a', 'a/b/c', '/b', 'a/', 'a b/c', 'a/b c', '../x', 'a/..', 'https://github.com/a/b', 'a/b;rm'])('recusa %s', (value) => {
    expect(parseGithubRepository(value)).toBeNull();
  });
});
