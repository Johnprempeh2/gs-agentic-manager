#if DEBUG
import Foundation

/// A made-up company file, for the export and import pages with no server.
enum DemoCompanyPackage {
    private static let manifest = #"""
    {"company":{"name":"Fernway Events"},
     "agents":[{"slug":"mica","name":"Mica","adapterType":"claude_local"},{"slug":"sage","name":"Sage","adapterType":"claude_local"},{"slug":"flint","name":"Flint","adapterType":"old_runner"}],
     "skills":[{"slug":"client-brief","key":"fernway/client-brief","name":"Client brief"}],
     "projects":[{"slug":"spring-fair","name":"Spring fair"}],
     "issues":[{"slug":"book-venue","title":"Book the venue","path":"tasks/book-venue/TASK.md"},{"slug":"weekly-report","title":"Weekly report","path":"tasks/weekly-report/TASK.md","recurring":true}],
     "envInputs":[{"key":"TICKETS_URL","agentSlug":"mica","kind":"plain","defaultValue":"https://tickets.example"},{"key":"MAIL_KEY","agentSlug":"sage","kind":"secret","defaultValue":""}]}
    """#

    static let export = #"""
    {"rootPath":"fernway-events","manifest":\#(manifest),"warnings":["Agent mica PATH override was omitted from export because it is system-dependent."],"paperclipExtensionPath":".paperclip.yaml",
     "files":{"README.md":"# Fernway Events","COMPANY.md":"# Fernway Events",".paperclip.yaml":"schema: \"paperclip/v1\"","agents/mica/AGENTS.md":"# Mica","agents/sage/AGENTS.md":"# Sage","agents/flint/AGENTS.md":"# Flint","projects/spring-fair/PROJECT.md":"# Spring fair","skills/client-brief/SKILL.md":"# Client brief"}}
    """#

    static var preview: String {
        let replacing = DemoMode.pageId == "importReplace"
        let plan = replacing
            ? #"{"companyAction":"none","agentPlans":[{"slug":"mica","action":"update","plannedName":"Mica","existingAgentId":"ag2"},{"slug":"sage","action":"create","plannedName":"Sage"},{"slug":"flint","action":"create","plannedName":"Flint"}],"projectPlans":[{"slug":"spring-fair","action":"update","plannedName":"Spring fair","existingProjectId":"p1"}],"issuePlans":[{"slug":"book-venue","action":"create","plannedTitle":"Book the venue"},{"slug":"weekly-report","action":"create","plannedTitle":"Weekly report"}]}"#
            : #"{"companyAction":"create","agentPlans":[{"slug":"mica","action":"create","plannedName":"Mica"},{"slug":"sage","action":"create","plannedName":"Sage"},{"slug":"flint","action":"create","plannedName":"Flint"}],"projectPlans":[{"slug":"spring-fair","action":"create","plannedName":"Spring fair"}],"issuePlans":[{"slug":"book-venue","action":"create","plannedTitle":"Book the venue"},{"slug":"weekly-report","action":"create","plannedTitle":"Weekly report"}]}"#
        return #"{"targetCompanyName":\#(replacing ? #""Greatstone""# : "null"),"plan":\#(plan),"manifest":\#(manifest),"envInputs":[{"key":"MAIL_KEY","agentSlug":"sage","kind":"secret","defaultValue":""}],"warnings":["Environment input TICKETS_URL for agent mica is system-dependent and may need manual adjustment after import."],"errors":[]}"#
    }
}
#endif
