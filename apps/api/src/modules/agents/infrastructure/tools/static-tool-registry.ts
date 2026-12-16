import { Inject, Injectable } from '@nestjs/common';
import type { AgentTool } from '../../application/ports/agent-tool.js';
import { KNOWLEDGE_SEARCH } from '../../application/ports/knowledge-search.js';
import type { KnowledgeSearch } from '../../application/ports/knowledge-search.js';
import { MEMORIES_REPOSITORY } from '../../application/ports/memories.repository.js';
import type { MemoriesRepository } from '../../application/ports/memories.repository.js';
import type { ToolRegistry } from '../../application/ports/tool-registry.js';
import { GhCliGithubGateway, loadGithubCliConfig } from '../github/gh-cli-github.gateway.js';
import { AskOpenAiTool } from './ask-openai.tool.js';
import { ForgetTool } from './forget.tool.js';
import { GetTemperatureTool } from './get-temperature.tool.js';
import { NodeCommandExecutor } from './node-command.executor.js';
import { NoteTool } from './note.tool.js';
import { OpenAiModelClient } from './openai-model.client.js';
import { RememberTool } from './remember.tool.js';
import { SearchKnowledgeTool } from './search-knowledge.tool.js';
import { CommentGithubIssueTool } from './github/comment-github-issue.tool.js';
import { CreateGithubIssueTool } from './github/create-github-issue.tool.js';
import { GetGithubPullRequestTool } from './github/get-github-pull-request.tool.js';
import { SubmitGithubPrReviewTool } from './github/submit-github-pr-review.tool.js';
import { loadRunCommandConfig, RunCommandTool } from './run-command.tool.js';
import { TavilySearchProvider } from './tavily-search.provider.js';
import { WebSearchTool } from './web-search.tool.js';

/** Catálogo fixo em código: para ter uma nova tool, crie a classe e inclua-a aqui. */
@Injectable()
export class StaticToolRegistry implements ToolRegistry {
  private readonly tools: readonly AgentTool[];

  constructor(
    @Inject(MEMORIES_REPOSITORY)
    memories: MemoriesRepository,
    @Inject(KNOWLEDGE_SEARCH)
    knowledge: KnowledgeSearch,
  ) {
    const executor = new NodeCommandExecutor();
    const github = new GhCliGithubGateway(executor, loadGithubCliConfig());
    this.tools = [
      new GetTemperatureTool(),
      new AskOpenAiTool(new OpenAiModelClient()),
      new RunCommandTool(executor, loadRunCommandConfig()),
      new WebSearchTool(new TavilySearchProvider()),
      new RememberTool(memories),
      new ForgetTool(memories),
      new NoteTool(),
      new SearchKnowledgeTool(knowledge),
      new CreateGithubIssueTool(github),
      new CommentGithubIssueTool(github),
      new GetGithubPullRequestTool(github),
      new SubmitGithubPrReviewTool(github),
    ];
  }

  list(): readonly AgentTool[] {
    return this.tools;
  }
}
