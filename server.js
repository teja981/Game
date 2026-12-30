const express=require('express'),http=require('http'),{Server}=require('socket.io');
const bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),db=require('./db');
const {MONGODB_URI,JWT_SECRET}=process.env;
if(!MONGODB_URI||!JWT_SECRET){console.error('Set MONGODB_URI and JWT_SECRET');process.exit(1)}
const app=express(),srv=http.createServer(app),io=new Server(srv),rooms={};
app.use(express.static(__dirname+'/public'));
app.use(express.json({limit:'20kb'}));
const hits={};setInterval(()=>{for(const k in hits)delete hits[k]},60000).unref();
const wrap=f=>(q,r)=>f(q,r).catch(e=>{console.error(e);r.status(500).json({error:'Server error. Try again.'})});
const who=t=>{try{return jwt.verify(t,JWT_SECRET).u}catch(e){return null}};
for(const kind of ['register','login'])app.post('/api/'+kind,wrap(async(q,r)=>{
  if((hits[q.ip]=(hits[q.ip]||0)+1)>20)return r.status(429).json({error:'Too many tries. Wait a minute.'});
  const u=String(q.body.username||'').trim().toLowerCase(),p=String(q.body.password||'');
  if(!/^[a-z0-9_]{3,10}$/.test(u)||p.length<6||p.length>60)return r.status(400).json({error:'Username: 3-10 letters or numbers. Password: 6 or more characters.'});
  const user=await db.find(u);
  if(kind==='register'){
    if(user)return r.status(409).json({error:'That username is taken.'});
    await db.create(u,await bcrypt.hash(p,10));
  }else if(!user||!await bcrypt.compare(p,user.hash))return r.status(401).json({error:'Wrong username or password.'});
  r.json({token:jwt.sign({u},JWT_SECRET,{expiresIn:'30d'})});
}));
const auth=(q,r,next)=>{q.user=who((q.headers.authorization||'').slice(7));q.user?next():r.status(401).json({error:'Please log in.'})};
app.get('/api/me',auth,wrap(async(q,r)=>{const x=await db.find(q.user);if(!x)return r.status(401).json({error:'Please log in.'});r.json({username:q.user,games:x.games||0,wins:x.wins||0,save:x.save||null})}));
app.put('/api/save',auth,wrap(async(q,r)=>{await db.setSave(q.user,typeof q.body.save==='string'?q.body.save:null);r.json({ok:true})}));
io.use((s,next)=>{s.data.user=who(s.handshake.auth.token);next(s.data.user?undefined:new Error('login'))});
io.on('connection',s=>{
  const room=()=>rooms[s.data.code], isHost=()=>room()&&room().seats[0]===s.id;
  const names=r=>r.names.map((n,i)=>r.seats[i]?n:'');
  s.on('create',(n,cb)=>{
    if(s.data.code||typeof cb!=='function'||![2,3,4,5].includes(n))return;
    let code;do code=Math.random().toString(36).slice(2,6).toUpperCase();while(rooms[code]);
    rooms[code]={n,seats:[s.id],names:[s.data.user],open:true};
    s.data.code=code;s.join(code);cb(code);
  });
  s.on('join',(code,cb)=>{
    const r=rooms[code];if(typeof cb!=='function'||s.data.code)return;
    if(!r||!r.open)return cb({error:'Room not found or already started.'});
    if(names(r).includes(s.data.user))return cb({error:'You are already in this room.'});
    let seat=1;while(seat<r.n&&r.seats[seat])seat++;
    if(seat===r.n)return cb({error:'Room is full.'});
    r.seats[seat]=s.id;r.names[seat]=s.data.user;
    s.data.code=code;s.data.seat=seat;s.join(code);cb({seat});
    io.to(r.seats[0]).emit('lobby',names(r));
  });
  s.on('lock',()=>{if(isHost()){const r=room();r.open=false;r.players=names(r).filter(Boolean)}});
  s.on('over',winner=>{const r=room();if(!isHost()||r.open||r.done)return;r.done=true;db.record(r.players,String(winner)).catch(console.error)});
  for(const ev of ['state','say'])s.on(ev,d=>{if(isHost())s.to(s.data.code).emit(ev,d)});
  s.on('ask',(seat,q,cb)=>{
    const id=isHost()&&room().seats[seat];if(!id)return cb(null);
    const t=io.sockets.sockets.get(id);if(!t)return cb(null);
    t.timeout(60000).emit('ask',q,(err,a)=>cb(err?null:a));
  });
  s.on('act',a=>{if(room()&&!isHost())io.to(room().seats[0]).emit('act',s.data.seat,a||{})});
  s.on('disconnect',()=>{
    const r=room();if(!r)return;
    if(r.seats[0]===s.id){s.to(s.data.code).emit('closed');delete rooms[s.data.code];return}
    r.seats[s.data.seat]=null;
    io.to(r.seats[0]).emit(r.open?'lobby':'left',r.open?names(r):s.data.seat);
  });
});
db.connect(MONGODB_URI).then(()=>srv.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)))).catch(e=>{console.error('MongoDB connection failed:',e.message);process.exit(1)});
