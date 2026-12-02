import {DurableObject} from "cloudflare:workers";

const DAY=86400000, ID=/^[0-9a-f]{32}$/;

// The namespace is created by the SQLite class migration, with no paid R2
// subscription, bucket provisioning, or separately provisioned database.
// Existing shares retain metadata only. Explicit commit snapshots store a
// bounded, sanitized HTML body for their short lifetime in a separate table.
export class ShareRegistry extends DurableObject {
  constructor(ctx,env){
    super(ctx,env);
    this.storage=ctx.storage;
    this.sql=ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, record TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS shares_created ON shares(created_at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS commit_snapshots (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, body BLOB NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS commit_snapshots_expiry ON commit_snapshots(expires_at)");
  }
  read(id){
    if(typeof id!=="string"||!ID.test(id))return null;
    const row=this.sql.exec("SELECT record FROM shares WHERE id=?",id).toArray()[0];
    return row?JSON.parse(row.record):null;
  }
  validateRecord(record){
    if(!record||!ID.test(record.id)||!Number.isSafeInteger(record.createdAt)||
       !Number.isSafeInteger(record.expiresAt)||record.expiresAt<=record.createdAt||
       record.expiresAt>record.createdAt+30*DAY||record.revokedAt!==null)
      throw new Error("invalid share record");
    const json=JSON.stringify(record);
    if(new TextEncoder().encode(json).byteLength>256*1024)throw new Error("share metadata too large");
    return json;
  }
  async scheduleCleanup(){
    if(await this.storage.getAlarm()===null)await this.storage.setAlarm(Date.now()+DAY);
  }
  async insert(record){
    if(record?.kind==="commit-snapshot")throw new Error("snapshot body required");
    const json=this.validateRecord(record);
    this.sql.exec("INSERT INTO shares(id,created_at,record) VALUES(?,?,?)",record.id,record.createdAt,json);
    await this.scheduleCleanup();
    return true;
  }
  async insertSnapshot(record,body){
    const json=this.validateRecord(record);
    if(record.kind!=="commit-snapshot"||record.expiresAt-record.createdAt!==DAY||
       !(body instanceof ArrayBuffer)||body.byteLength===0||body.byteLength>512*1024||
       record.files?.["index.html"]?.bytes!==body.byteLength)
      throw new Error("invalid commit snapshot");
    this.storage.transactionSync(()=>{
      this.sql.exec("DELETE FROM commit_snapshots WHERE expires_at<=?",Date.now());
      const size=this.sql.exec("SELECT COALESCE(SUM(length(body)),0) AS bytes FROM commit_snapshots").toArray()[0].bytes;
      if(size+body.byteLength>32*1024*1024)throw new Error("snapshot storage limit");
      this.sql.exec("INSERT INTO shares(id,created_at,record) VALUES(?,?,?)",record.id,record.createdAt,json);
      this.sql.exec("INSERT INTO commit_snapshots(id,expires_at,body) VALUES(?,?,?)",record.id,record.expiresAt,body);
    });
    await this.scheduleCleanup();
    return true;
  }
  readSnapshot(id){
    const record=this.read(id);
    if(record?.kind!=="commit-snapshot"||record.revokedAt||record.expiresAt<=Date.now())return null;
    return this.sql.exec("SELECT body FROM commit_snapshots WHERE id=? AND expires_at>?",id,Date.now()).toArray()[0]?.body??null;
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
      this.storage.transactionSync(()=>{
        this.sql.exec("UPDATE shares SET record=? WHERE id=?",JSON.stringify(record),id);
        this.sql.exec("DELETE FROM commit_snapshots WHERE id=?",id);
      });
    }
    return true;
  }
  async alarm(){
    // Snapshot bodies expire after 24h; authorization metadata keeps the
    // existing bounded history and remains independently revocable.
    this.sql.exec("DELETE FROM commit_snapshots WHERE expires_at<=?",Date.now());
    const old=this.sql.exec("SELECT id FROM shares WHERE created_at<=? ORDER BY created_at LIMIT 1000",Date.now()-32*DAY).toArray();
    for(const row of old)this.sql.exec("DELETE FROM shares WHERE id=?",row.id);
    if(this.sql.exec("SELECT id FROM shares LIMIT 1").toArray().length)
      await this.storage.setAlarm(Date.now()+(old.length===1000?60000:DAY));
  }
}
