// Appli photo hors ligne : chaque photo et chaque fiche (nom, commentaire) entre dans une file locale
// (IndexedDB), envoyée au serveur Apps Script de Fox dès qu'il y a du réseau. Le serveur range tout dans le
// Drive de Fox. Chaque téléphone a son propre secret et doit être approuvé par Fox. Rejouer un envoi ne crée
// pas de doublon.
"use strict";
var SERVER_URL="https://script.google.com/macros/s/AKfycbzJ48IfYcGOYVVwlLSXIw1mGEQp4ITYwIjbdvFqRZ52GSbwT4iFI8Gbycuao_OALwvVpA/exec"; // adresse /exec du déploiement Apps Script (serveur/photos.gs)
function $(i){return document.getElementById(i);}
function st(t){$("st").textContent=t;}
function p2(x){return ("0"+x).slice(-2);}
function pad3(n){return ("00"+n).slice(-3);}
function clean(s){return String(s||"").replace(/[\\\/:*?"<>|]/g,"").trim().slice(0,60);}
function stamp(){var d=new Date();return "Salve "+p2(d.getDate())+"-"+p2(d.getMonth()+1)+"-"+d.getFullYear()+" "+p2(d.getHours())+"-"+p2(d.getMinutes());}
function load(k,def){try{return JSON.parse(localStorage.getItem(k))||def;}catch(e){return def;}}
function keep(k,v){localStorage.setItem(k,JSON.stringify(v));}

/* Réglage : nom du téléphone (il sépare ses dossiers de ceux des autres téléphones). */
var C=load("photoCfg",{dev:""});
function ready(){return !!C.dev;}
function showSetup(){$("cdev").value=C.dev;$("setup").hidden=false;$("main").hidden=true;}
$("save").onclick=function(){var dev=clean($("cdev").value);
 if(!dev){$("cst").textContent="Donne un nom à ce téléphone.";return;}
 C={dev:dev};keep("photoCfg",C);$("setup").hidden=true;$("main").hidden=false;pump();};
$("reglages").onclick=showSetup;

/* Identité du téléphone : générée ici, jamais dans le code. Le serveur ne garde que l'empreinte du secret. */
function rnd(n){var a=new Uint8Array(n);crypto.getRandomValues(a);return Array.from(a,function(b){return ("0"+b.toString(16)).slice(-2);}).join("");}
var ME=load("photoDevice",null);if(!ME){ME={id:rnd(12),secret:rnd(32)};keep("photoDevice",ME);}
var isAdmin=false;

/* État courant : salve, n° d'objet, n° de photo dans l'objet. */
var S=load("photoState",null)||{sess:stamp(),n:1,k:0,label:"",com:""};
function save(){keep("photoState",S);}
function show(){$("sessname").textContent=S.sess;$("subj").textContent="F"+("00"+S.n).slice(-3);$("cnt").textContent=S.k;}

/* File d'envoi persistante. */
var db=null,Q=0;
function openDb(){return new Promise(function(ok,ko){var r=indexedDB.open("photos",1);
 r.onupgradeneeded=function(){r.result.createObjectStore("ops",{autoIncrement:true});};
 r.onsuccess=function(){ok(r.result);};r.onerror=function(){ko(r.error);};});}
function tx(mode,fn){return new Promise(function(ok,ko){var t=db.transaction("ops",mode),r=fn(t.objectStore("ops"));
 t.oncomplete=function(){ok(r.result);};t.onerror=function(){ko(t.error);};t.onabort=function(){ko(t.error);};});}
function add(op){return tx("readwrite",function(s){return s.add(op);});}
function del(key){return tx("readwrite",function(s){return s.delete(key);});}
function count(){return tx("readonly",function(s){return s.count();});}
function first(){return new Promise(function(ok,ko){var r=db.transaction("ops").objectStore("ops").openCursor();
 r.onsuccess=function(){var c=r.result;ok(c?{key:c.key,op:c.value}:null);};r.onerror=function(){ko(r.error);};});}
function refresh(){return count().then(function(c){Q=c;$("q").textContent=c;rafInfo();});}

/* Serveur. */
function call(body){
 if(!SERVER_URL)return Promise.reject(new Error("adresse du serveur pas encore réglée"));
 body.dev={id:ME.id,secret:ME.secret,name:C.dev};
 var ctl=new AbortController(),to=setTimeout(function(){ctl.abort();},120000);
 // text/plain : pas de pré-requête CORS, Apps Script n'en gère pas.
 return fetch(SERVER_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify(body),signal:ctl.signal})
  .then(function(r){if(!r.ok)throw new Error("HTTP "+r.status);return r.json();})
  .then(function(j){if(j.state){var e=new Error(j.error);e.state=j.state;throw e;}if(!j.ok)throw new Error(j.error||"refus du serveur");
   if(j.admin!==undefined){isAdmin=j.admin;$("phonesb").hidden=!isAdmin;}return j;})
  .finally(function(){clearTimeout(to);});}
function b64(blob){return new Promise(function(ok,ko){var r=new FileReader();r.onload=function(){ok(String(r.result).split(",")[1]);};r.onerror=function(){ko(r.error);};r.readAsDataURL(blob);});}
function send(op){
 if(op.blob)return b64(op.blob).then(function(d){return call({op:{sess:op.sess,n:op.n,k:op.k,b64:d}});});
 return call({op:{sess:op.sess,n:op.n,label:op.label,comment:op.comment}});}

var running=false,delay=5000,timer=null,hello=false;
function pump(){if(running||!db||!ready())return;clearTimeout(timer);
 if(!navigator.onLine){st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");return;}
 running=true;
 first().then(function(it){
  // File vide : un simple bonjour au serveur, pour que ce téléphone se présente et connaisse son statut.
  if(!it){if(hello){running=false;delay=5000;st("Tout est envoyé ✓");return;}
   return call({}).then(function(){hello=true;running=false;st("Tout est envoyé ✓");});}
  st("Envoi… ("+Q+" en attente)");
  return send(it.op).then(function(){hello=true;return del(it.key);}).then(function(){delay=5000;running=false;return refresh();}).then(pump);
 }).catch(function(e){running=false;refresh();
  if(e&&e.state==="attente"){st("Ce téléphone (« "+C.dev+" ») attend l'autorisation de Fox. "+Q+" élément(s) gardé(s), nouvel essai dans 1 min.");timer=setTimeout(pump,60000);return;}
  if(e&&e.state==="refuse"){st("Ce téléphone a été refusé par Fox. "+Q+" élément(s) gardé(s) sur le téléphone.");return;}
  st("Envoi impossible ("+(e&&e.message||e)+"). Gardé sur le téléphone, nouvel essai dans "+Math.round(delay/1000)+" s.");
  timer=setTimeout(pump,delay);delay=Math.min(delay*2,60000);});}
window.addEventListener("online",function(){delay=5000;pump();});
window.addEventListener("offline",function(){st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");});
document.addEventListener("visibilitychange",function(){if(!document.hidden){delay=5000;pump();}});

function enqueue(op){return add(op).then(refresh).then(pump)
 .catch(function(e){st("Photo NON enregistrée : "+(e&&e.message||e));});}

/* Photos : n° réservé à la prise, pour ne pas glisser dans l'objet suivant. */
function reserve(){var t={sess:S.sess,n:S.n,k:++S.k};save();show();return t;}
function finish(t,blob){if(!blob){st("Photo NON enregistrée (conversion impossible).");return;}
 if(t.n===S.n&&t.sess===S.sess){var i=document.createElement("img");i.src=URL.createObjectURL(blob);$("thumbs").appendChild(i);}
 t.blob=blob;enqueue(t);}
function toJpeg(src,w,h,q,cb){var k=Math.min(1,2000/Math.max(w,h)),c=document.createElement("canvas");
 c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext("2d").drawImage(src,0,0,c.width,c.height);c.toBlob(cb,"image/jpeg",q);}
function shrink(file,t){var img=new Image(),url=URL.createObjectURL(file);
 img.onload=function(){URL.revokeObjectURL(url);toJpeg(img,img.width,img.height,0.85,function(b){finish(t,b);});};
 img.onerror=function(){URL.revokeObjectURL(url);st("Image illisible : "+file.name);};
 img.src=url;}
function take(){var fs=[].slice.call(this.files);this.value="";fs.forEach(function(f){shrink(f,reserve());});}
$("file").onchange=take;$("gal").onchange=take;
$("shot").onclick=function(){$("file").click();};
$("gbtn").onclick=function(){$("gal").click();};

/* Nom et commentaire : mis en file à chaque modification. */
function meta(){S.label=$("label").value.trim();S.com=$("com").value.trim();save();
 enqueue({sess:S.sess,n:S.n,label:S.label,comment:S.com});}
function metaPending(){return $("label").value.trim()!==S.label||$("com").value.trim()!==S.com;}
$("label").onchange=meta;$("com").onchange=meta;
function clearObject(){$("label").value="";$("com").value="";$("thumbs").innerHTML="";}
function next(){if(metaPending())meta();S.n++;S.k=0;S.label="";S.com="";save();clearObject();show();st("Prêt pour l'objet suivant");rafInfo();}
$("next").onclick=next;
$("sess").onclick=function(){var n=prompt("Nom de la nouvelle salve :",stamp());if(n===null||!n.trim())return;
 if(metaPending())meta();S={sess:n.replace(/[\\\/:*?"<>|]/g,"").trim(),n:1,k:0,label:"",com:""};save();clearObject();show();st("Nouvelle salve : "+S.sess);};

/* Mode rafale : caméra dans la page, aucune sortie vers l'appli photo du téléphone. */
var stream=null,vd=$("v");
function rafInfo(){$("rafinfo").textContent=$("subj").textContent+" : "+S.k+" photo(s)"+(Q?" · "+Q+" en attente d'envoi":" · tout est envoyé");}
$("rafb").onclick=function(){$("raf").hidden=false;rafInfo();
 navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:3840},height:{ideal:2160}},audio:false})
  .then(function(s){stream=s;vd.srcObject=s;})
  .catch(function(e){$("rafinfo").textContent="Caméra indisponible ("+e.name+"). Utilise Ajouter depuis la galerie.";});};
$("rshot").onclick=function(){if(!vd.videoWidth)return;
 var t=reserve();toJpeg(vd,vd.videoWidth,vd.videoHeight,0.88,function(b){finish(t,b);});vd.style.opacity=0.2;setTimeout(function(){vd.style.opacity=1;},120);rafInfo();};
$("rnext").onclick=next;
$("rend").onclick=function(){if(stream)stream.getTracks().forEach(function(t){t.stop();});stream=null;vd.srcObject=null;$("raf").hidden=true;};

/* Téléphones : approbation par l'administrateur (le téléphone de Fox). */
var ETATS={ok:"autorisé",attente:"en attente",refuse:"refusé"};
function phones(req){$("plist").textContent="Chargement…";
 call(req||{admin:"list"}).then(function(j){var box=$("plist");box.innerHTML="";
  j.devices.forEach(function(d){var row=document.createElement("div");row.className="card";
   var t=document.createElement("div");t.innerHTML="<b></b> <span class=small></span>";
   t.firstChild.textContent=d.name+(d.id===ME.id?" (ce téléphone)":"");t.lastChild.textContent=d.admin?"administrateur":ETATS[d.state];row.appendChild(t);
   if(!d.admin)[["ok","Autoriser"],["refuse","Refuser"],["supprime","Supprimer"]].forEach(function(a){if(a[0]===d.state)return;
    var b=document.createElement("button");b.textContent=a[1];b.className="mini";
    b.onclick=function(){if(a[0]==="supprime"&&!confirm("Supprimer « "+d.name+" » ? Il devra redemander l'autorisation."))return;phones({admin:"set",id:d.id,state:a[0]});};row.appendChild(b);});
   box.appendChild(row);});})
 .catch(function(e){$("plist").textContent="Impossible de charger la liste : "+(e&&e.message||e);});}
$("phonesb").onclick=function(){$("phones").hidden=false;$("main").hidden=true;phones();};
$("pclose").onclick=function(){$("phones").hidden=true;$("main").hidden=false;};

/* Démarrage. */
localStorage.removeItem("photoTok");localStorage.removeItem("photoFolders"); // restes de la version OAuth
$("label").value=S.label;$("com").value=S.com;show();
if(ready())$("main").hidden=false;else showSetup();
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js");
openDb().then(function(d){db=d;return refresh();}).then(pump)
 .catch(function(e){$("warn").textContent="Stockage local indisponible ("+(e&&e.message||e)+") : les photos ne peuvent pas être gardées.";});
