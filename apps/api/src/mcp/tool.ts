import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import type { Db } from '../db/client.js';

/** The record a call is about, the only part of its data that goes into the log. */
export interface ToolSubject {
  recipeId?: string;
  applianceId?: string;
}

export interface ToolContext {
  db: Db;
  /** Puts the record of this call into its log line; call it as soon as the id is known, so a refusal has it too. */
  about(subject: ToolSubject): void;
}

/**
 * One thing the external chat can do. `run` calls the same services as the REST routes and returns the data of the
 * answer (sent as JSON); it refuses by throwing a `ServiceRefusal`.
 */
export interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  /** In Bulgarian, shown to the person. */
  title: string;
  /** In Bulgarian, for the model: what comes back and when to call it. */
  description: string;
  /** `z.strictObject`, so a misspelled field is refused instead of ignored. */
  input: S;
  annotations: ToolAnnotations;
  run(context: ToolContext, input: z.output<S>): Promise<object>;
}

/** Tools on one topic with the rules the chat follows for them, a module of `mcp/tools/`. */
export interface ToolGroup {
  /** Heading of `instructions`, in Bulgarian. */
  topic: string;
  instructions: string;
  tools: Tool[];
}

/** Keeps the input type of `run` in step with `input`. */
export function defineTool<S extends z.ZodObject>(tool: Tool<S>): Tool {
  return tool as unknown as Tool;
}

/** Annotations of a tool that only reads the family's own data. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  openWorldHint: false,
};

/**
 * Annotations of a tool that writes but loses nothing. `destructiveHint` is explicit, because a client takes a missing
 * one as destructive.
 */
export const WRITES: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};
