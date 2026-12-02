#!/usr/bin/env python3
"""Build a private, version-bound share allowlist from the existing catalog.

Only source bytes that already belong to the selected report may be copied.
Never put this generated manifest or a credential inside public/.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import time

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


def publish_claims(root, reports):
    """Only a hash of the one-time publication capability is deployed."""
    path=root/".to-pages/publish-claims.json"
    if path.is_symlink():
        raise ValueError("Linked publication claims file")
    if not path.exists():
        return {}
    data=json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data,dict) or len(data)>1000:
        raise ValueError("Invalid publication claims")
    now=int(time.time()*1000)
    result={}
    for key,claim in data.items():
        if not re.fullmatch(r"[0-9a-f]{64}",key) or not isinstance(claim,dict):
            raise ValueError("Invalid publication claim")
        target=claim.get("path")
        digest=claim.get("source_sha256")
        expires=claim.get("expires_at")
        if (not safe_path(target) or not target.startswith("reports/")
                or not isinstance(digest,str) or not re.fullmatch(r"[0-9a-f]{64}",digest)
                or type(expires) is not int):
            raise ValueError("Invalid publication claim fields")
        if expires<=now or expires>now+2*60*60*1000:
            continue
        if target in reports and reports[target]["files"]["index.html"]["sha256"]==digest:
            result[key]={"path":target,"source_sha256":digest,"expires_at":expires}
    return result


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--root",type=Path,default=ROOT)
    ap.add_argument("--out",type=Path,default=ROOT/"worker/generated.mjs")
    args=ap.parse_args()
    data=build(args.root)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    projection=home_index(args.root)
    claims=publish_claims(args.root,data)
    args.out.write_text("export default "+json.dumps(data,ensure_ascii=True,sort_keys=True,separators=(",",":"))+";\nexport const homeIndex="+json.dumps(projection,ensure_ascii=True,separators=(",",":"))+";\nexport const publishClaims="+json.dumps(claims,ensure_ascii=True,separators=(",",":"))+";\n",encoding="utf-8")
    print("Share allowlist:",len(data),"registered report versions")


if __name__=="__main__":
    main()
