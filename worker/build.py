#!/usr/bin/env python3
"""Build a private, version-bound share allowlist from the existing catalog.

Only source bytes that already belong to the selected report may be copied.
Never put this generated manifest or a credential inside public/.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parent.parent
IMAGE_TYPES={".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",
             ".gif":"image/gif",".webp":"image/webp",".avif":"image/avif",".svg":"image/svg+xml"}
SEGMENT=re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*\Z")


def safe_path(path):
    return isinstance(path,str) and all(SEGMENT.fullmatch(s) and s not in (".","..")
                                         for s in path.split("/"))


def file_record(path, mime):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Report contains an absent or linked asset")
    data=path.read_bytes()
    if len(data)>25*1024*1024:
        raise ValueError("Asset exceeds 25 MiB")
    return {"sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),"type":mime}


def build(root):
    root=root.resolve()
    public=root/"public"
    catalog_file=root/".to-pages/catalog.json"
    if public.is_symlink() or catalog_file.is_symlink():
        raise ValueError("Linked catalog or output is not supported")
    catalog=json.loads(catalog_file.read_text(encoding="utf-8"))
    if catalog.get("output_dir")!="public" or catalog.get("schema") not in (1,2):
        raise ValueError("Unexpected catalog layout")
    # Fail closed if any catalog entry has invalid path or duplicate identity.
    versions={}
    for topic in catalog["topics"]:
        for version in topic["versions"]:
            p=version["path"]
            if not safe_path(p) or not p.startswith("reports/") or p in versions:
                raise ValueError("Invalid or duplicate shareable version path")
            versions[p]=(topic["title"],version["label"])
    result={}
    for p,(title,label) in sorted(versions.items()):
        folder=public/p
        current=public
        for part in p.split("/"):
            current=current/part
            if current.is_symlink() or not current.is_dir():
                raise ValueError("Invalid report directory")
        files={"index.html":file_record(folder/"index.html","text/html; charset=utf-8")}
        for f in sorted(folder.rglob("*")):
            if f.is_symlink():
                raise ValueError("Linked report asset")
            if not f.is_file():
                continue
            rel=f.relative_to(folder).as_posix()
            # Exclude any other catalog version, even when its directory is nested.
            absolute=f.relative_to(public).as_posix()
            if any(other!=p and absolute.startswith(other+"/") and other.startswith(p+"/")
                   for other in versions):
                continue
            if f.suffix.lower() in IMAGE_TYPES and safe_path(rel):
                files[rel]=file_record(f,IMAGE_TYPES[f.suffix.lower()])
        result[p]={"title":title,"version":label,"files":files}
    return result


def home_index(root):
    """Allowlist only topic title, project, and dates. No report body or index HTML."""
    catalog=json.loads((root/".to-pages/catalog.json").read_text(encoding="utf-8"))
    groups={}
    for topic in catalog["topics"]:
        project=topic.get("project") or ""
        collection=topic.get("collection") or ""
        versions=topic["versions"]
        key=(project,collection,"" if collection else versions[0]["path"])
        updated=max((v.get("updated_at") or v.get("published_at") or "" for v in versions),default="")
        created=min((v["published_at"] for v in versions if v.get("published_at")),default="")
        item=groups.setdefault(key,{"title":collection or topic["title"],"project":project,"updated":"","created":""})
        item["updated"]=max(item["updated"],updated)
        if created:
            item["created"]=min(item["created"],created) if item["created"] else created
    return sorted(groups.values(),key=lambda g:(g["project"],g["title"],g["updated"]))


def archive_index(root):
    """Small, owner-only live catalog projection for the managed homepage.

    Match to-pages archive-data ordering, including the newest registration
    when version publication times are equal. Do not read report bodies or
    regenerate the homepage/search index.
    """
    catalog=json.loads((root/".to-pages/catalog.json").read_text(encoding="utf-8"))
    def stamp(value):
        return datetime.fromisoformat(value.replace("Z","+00:00")) if value else datetime.min.replace(tzinfo=timezone.utc)
    topics=[]
    for topic in catalog["topics"]:
        versions=topic["versions"]
        ordered=sorted(reversed(versions),key=lambda v:stamp(v.get("published_at")),reverse=True)
        updated=max((v.get("updated_at") or v.get("published_at") for v in versions),key=stamp)
        topics.append({
            "id":topic.get("id") or versions[0]["path"],
            "title":topic["title"],
            "description":topic.get("description",""),
            "category":topic.get("category","未分类"),
            "project":topic.get("project",""),
            "collection":topic.get("collection",""),
            "updated":updated,
            "versions":[{"path":v["path"],"href":"./"+v["path"]+"/","label":v["label"],
                         "date":v.get("published_at"),"summary":v.get("summary","")} for v in ordered],
        })
    topics.sort(key=lambda t:(t["id"],t["versions"][0]["path"]))
    topics.sort(key=lambda t:stamp(t["updated"]),reverse=True)
    return topics


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--root",type=Path,default=ROOT)
    ap.add_argument("--out",type=Path,default=ROOT/"worker/generated.mjs")
    args=ap.parse_args()
    data=build(args.root)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    projection=home_index(args.root)
    args.out.write_text("export default "+json.dumps(data,ensure_ascii=True,sort_keys=True,separators=(",",":"))+";\nexport const homeIndex="+json.dumps(projection,ensure_ascii=True,separators=(",",":"))+";\nexport const archiveIndex="+json.dumps(archive_index(args.root),ensure_ascii=True,separators=(",",":"))+";\n",encoding="utf-8")
    print("Share allowlist:",len(data),"registered report versions")


if __name__=="__main__":
    main()
