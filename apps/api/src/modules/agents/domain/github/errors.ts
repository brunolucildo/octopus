/** O GitHub recusou comentários inline porque a linha não faz parte do diff (spec 0015, R11a). */
export class GithubLineOutsideDiffError extends Error {
  constructor() {
    super('Linha fora do diff.');
    this.name = 'GithubLineOutsideDiffError';
  }
}

/** O GitHub não deixa o autor aprovar nem pedir mudanças no próprio PR (spec 0015, R11b). */
export class GithubOwnPullRequestError extends Error {
  constructor() {
    super('O revisor é o autor do PR.');
    this.name = 'GithubOwnPullRequestError';
  }
}
