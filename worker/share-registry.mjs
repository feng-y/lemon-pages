import {DurableObject} from "cloudflare:workers";

const DAY=86400000, ID=/^[0-9a-f]{32}$/;

// The namespace is created by the SQLite class migration, with no paid R2
// subscription, bucket provisioning, or separately provisioned database.
// It stores authorization metadata only, never report or asset bytes.
export class ShareRegistry extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.storage=ctx.storage;
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, record TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS shares_created ON shares(created_at)");
  }
  read(id){
    if(typeof id!=="string"||!ID.test(id))return null;
    const row=this.sql.exec("SELECT record FROM shares WHERE id=?",id).toArray()[0];
    return row?JSON.parse(row.record):null;
  }
  async insert(record){
    if(!record||!ID.test(record.id)||!Number.isSafeInteger(record.createdAt)||
       !Number.isSafeInteger(record.expiresAt)||record.expiresAt<=record.createdAt||
       record.expiresAt>record.createdAt+30*DAY||record.revokedAt!==null)
      throw new Error("invalid share record");
    const json=JSON.stringify(record);
    if(new TextEncoder().encode(json).byteLength>256*1024)throw new Error("share metadata too large");
    this.sql.exec("INSERT INTO shares(id,created_at,record) VALUES(?,?,?)",record.id,record.createdAt,json);
    // Expiry is enforced by the Worker even if cleanup is delayed. Only
    // metadata is retained for up to 32 days; cleanup is bounded and retried.
    if(await this.storage.getAlarm()===null)await this.storage.setAlarm(Date.now()+DAY);
    return true;
  }
  listRecords(cursor=""){
    if(cursor!==""&&!ID.test(cursor))throw new Error("invalid cursor");
    const rows=this.sql.exec("SELECT id,record FROM shares WHERE id>? ORDER BY id LIMIT 21",cursor).toArray();
    return {records:rows.slice(0,20).map(row=>JSON.parse(row.record)),
      cursor:rows.length>20?rows[19].id:""};
  }
  revoke(id){
    const record=this.read(id);
    if(!record)return false;
    if(!record.revokedAt){
      record.revokedAt=Date.now();
      this.sql.exec("UPDATE shares SET record=? WHERE id=?",JSON.stringify(record),id);
    }
    return true;
  }
  async alarm(){
    const old=this.sql.exec("SELECT id FROM shares WHERE created_at<=? ORDER BY created_at LIMIT 1000",Date.now()-32*DAY).toArray();
    for(const row of old)this.sql.exec("DELETE FROM shares WHERE id=?",row.id);
    if(this.sql.exec("SELECT id FROM shares LIMIT 1").toArray().length)
      await this.storage.setAlarm(Date.now()+(old.length===1000?60000:DAY));
  }
}
