CREATE INDEX IF NOT EXISTS "tool_access_audit_gateway_token_idx" ON "tool_access_audit_events" USING btree ("gateway_token_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_call_events_gateway_token_idx" ON "tool_call_events" USING btree ("gateway_token_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_gateway_sessions_gateway_token_idx" ON "tool_gateway_sessions" USING btree ("gateway_token_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_invocations_gateway_token_idx" ON "tool_invocations" USING btree ("gateway_token_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_mcp_gateway_tokens_expiry_idx" ON "tool_mcp_gateway_tokens" USING btree ("expires_at","id");