/** Loosely typed JSON from a third-party spec. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export type ParamType = 'string' | 'number' | 'boolean' | 'json';

export interface ParamSpec {
  name: string;
  /** Where a REST parameter goes. GraphQL arguments use `arg`. */
  in: 'path' | 'query' | 'body' | 'arg';
  type: ParamType;
  required: boolean;
  description?: string;
  enum?: string[];
  /** GraphQL type reference (e.g. `ID!`) used when declaring query variables. */
  gqlType?: string;
}

export interface Candidate {
  /** Valid MCP tool name, unique within the analysis. */
  name: string;
  description: string;
  readOnly: boolean;
  score: number;
  params: ParamSpec[];
  rest?: { method: string; path: string };
  gql?: { operation: 'query' | 'mutation'; field: string; selection: string };
}

export interface Analysis {
  kind: 'rest' | 'graphql';
  title: string;
  /** REST base URL, or the GraphQL endpoint. May be empty when the source doesn't say. */
  baseUrl: string;
  candidates: Candidate[];
}
