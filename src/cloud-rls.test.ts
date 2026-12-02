/// <reference types="node" />
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('PostgreSQLのRLSと更新関数がアカウント間の読み書きと競合を遮断する',async()=>{
  const db=new PGlite()
  const alice='00000000-0000-4000-8000-000000000001'
  const bob='00000000-0000-4000-8000-000000000002'
  const document='{"schemaVersion":1,"step":3}'
  const as=async(account:string)=>{
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[account])
  }
  const publish=(revision:number)=>db.query<{value:number}>('select public.publish_household_snapshot($1,$2) as value',[revision,document])
  const rows=()=>db.query('select owner_id, revision from public.household_snapshots')
  try {
    await db.exec(`
      create role authenticated; create role anon;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable
      as 'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
      grant usage on schema auth to anon,authenticated;
      insert into auth.users values ('${alice}'),('${bob}');
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/202612020001_household_snapshots.sql',import.meta.url),'utf8'))
    await db.exec('set role anon')
    await expect(rows()).rejects.toMatchObject({code:'42501'})
    await expect(publish(0)).rejects.toMatchObject({code:'42501'})
    await as(alice)
    expect((await publish(0)).rows).toEqual([{value:1}])
    await expect(publish(0)).rejects.toMatchObject({code:'40001'})
    expect((await publish(1)).rows).toEqual([{value:2}])
    await expect(publish(1)).rejects.toMatchObject({code:'40001'})
    await as(bob)
    expect((await rows()).rows).toEqual([])
    await expect(db.query('update public.household_snapshots set document=$1 where owner_id=$2',[document,alice])).rejects.toMatchObject({code:'42501'})
    await expect(publish(2)).rejects.toMatchObject({code:'40001'})
    expect((await publish(0)).rows).toEqual([{value:1}])
    expect((await rows()).rows).toEqual([{owner_id:bob,revision:1}])
    await as(alice)
    expect((await rows()).rows).toEqual([{owner_id:alice,revision:2}])
  } finally {
    await db.close()
  }
},15000)
