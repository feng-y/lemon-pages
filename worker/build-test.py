"""Build the synthetic test manifest plus the two real Rook prototypes."""
import json
from pathlib import Path
from build import build, home_index, archive_index

root=Path(__file__).resolve().parent.parent
fixtures=root/"worker/fixtures"
reports=build(fixtures)
production=build(root)
for path in ("reports/rook-kanban-issue-ui-v2","reports/rook-kanban-issue-ui-v3"):
    reports[path]=production[path]
(root/"worker/generated.mjs").write_text(
    "export default "+json.dumps(reports,ensure_ascii=True,sort_keys=True,separators=(",",":"))+
    ";\nexport const homeIndex="+json.dumps(home_index(fixtures),ensure_ascii=True,separators=(",",":"))+
    ";\nexport const archiveIndex="+json.dumps(
        [t for t in archive_index(root) if t["id"]=="rook-kanban-issue-ui"]+archive_index(fixtures),
        ensure_ascii=True,separators=(",",":"))+";\n",
    encoding="utf-8")
