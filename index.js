require('dotenv').config();
const { Client, Events, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, GatewayIntentBits, Partials } = require('discord.js');
const { QuickDB } = require("quick.db");
const express = require('express');
const session = require('express-session');
const axios = require('axios');
const path = require('path');

const db = new QuickDB();
const client = new Client({ 
    intents: [3276799],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

const app = express();
const PREMIUM_USERS = ['ID_DISCORD_KAMU']; 

app.use(express.static('public'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({ secret: 'aily_super_secret', resave: false, saveUninitialized: false }));
app.set('view engine', 'ejs');

// ================= BOT SYSTEM =================

// 1. Welcome & Goodbye System
client.on(Events.GuildMemberAdd, async member => {
    const data = await db.get(`welcome_${member.guild.id}`);
    if (!data || !data.channel) return;
    const channel = member.guild.channels.cache.get(data.channel);
    if (channel) {
        channel.send(data.message.replace('{user}', `<@${member.id}>`).replace('{server}', member.guild.name));
    }
    // Auto Role
    const roleId = await db.get(`autorole_${member.guild.id}`);
    if (roleId) member.roles.add(roleId).catch(() => {});
});

client.on(Events.GuildMemberRemove, async member => {
    const data = await db.get(`goodbye_${member.guild.id}`);
    if (!data || !data.channel) return;
    const channel = member.guild.channels.cache.get(data.channel);
    if (channel) {
        channel.send(data.message.replace('{user}', member.user.tag));
    }
});

// 2. Leveling System
client.on(Events.MessageCreate, async message => {
    if (message.author.bot || !message.guild) return;
    
    const lvlEnabled = await db.get(`lvl_status_${message.guild.id}`);
    if (lvlEnabled) {
        let xp = await db.get(`xp_${message.author.id}_${message.guild.id}`) || 0;
        let level = await db.get(`lvl_${message.author.id}_${message.guild.id}`) || 1;
        
        xp += 10;
        if (xp >= level * 100) {
            level++;
            xp = 0;
            const lvlChanId = await db.get(`lvl_channel_${message.guild.id}`);
            const channel = message.guild.channels.cache.get(lvlChanId) || message.channel;
            channel.send(`🎉 Selamat <@${message.author.id}>, kamu naik ke **Level ${level}**!`);
        }
        await db.set(`xp_${message.author.id}_${message.guild.id}`, xp);
        await db.set(`lvl_${message.author.id}_${message.guild.id}`, level);
    }
});

// 3. Verification Interaction
client.on(Events.InteractionCreate, async i => {
    if (i.customId === 'verify_btn') {
        const roleId = await db.get(`verify_role_${i.guildId}`);
        if (!roleId) return i.reply({ content: "Role belum di-set!", ephemeral: true });
        await i.member.roles.add(roleId).catch(() => {});
        i.reply({ content: "✅ Verifikasi Berhasil!", ephemeral: true });
    }
});

// ================= WEB ROUTES =================

app.get('/', (req, res) => res.render('index', { user: req.session.user || null }));

app.get('/login', (req, res) => {
    const url = `https://discord.com/api/oauth2/authorize?client_id=${process.env.CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.REDIRECT_URI)}&response_type=code&scope=identify%20guilds`;
    res.redirect(url);
});

// ... (codingan yang tadi)

// PASTIKAN BAGIAN LOGIN DAN LISTEN ADA CONSOLE.LOG NYA
client.login(process.env.TOKEN).then(() => {
    console.log(`✅ DISCORD BOT: Terhubung sebagai ${client.user.tag}`);
}).catch(err => {
    console.error("❌ DISCORD BOT: Gagal login! Cek TOKEN di .env kamu.");
});

app.listen(3000, () => {
    console.log("✅ WEBSITE: Dashboard AILy jalan di http://localhost:3000");
    console.log("--------------------------------------------------");
});

app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    const params = new URLSearchParams({
        client_id: process.env.CLIENT_ID, client_secret: process.env.CLIENT_SECRET,
        grant_type: 'authorization_code', code, redirect_uri: process.env.REDIRECT_URI
    });
    const tokenRes = await axios.post('https://discord.com/api/oauth2/token', params);
    const userRes = await axios.get('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tokenRes.data.access_token}` } });
    const guildsRes = await axios.get('https://discord.com/api/users/@me/guilds', { headers: { Authorization: `Bearer ${tokenRes.data.access_token}` } });
    req.session.user = userRes.data;
    req.session.guilds = guildsRes.data;
    res.redirect('/select-server');
});

app.get('/select-server', (req, res) => {
    if (!req.session.user) return res.redirect('/');
    const servers = req.session.guilds.filter(g => (BigInt(g.permissions) & 0x8n) && client.guilds.cache.has(g.id));
    res.render('select-server', { servers, user: req.session.user });
});

app.get('/dashboard/:id', async (req, res) => {
    const guild = client.guilds.cache.get(req.params.id);
    if (!guild) return res.redirect('/select-server');
    
    const isPremium = PREMIUM_USERS.includes(req.session.user.id);
    const channels = guild.channels.cache.filter(c => c.type === 0).map(c => ({ id: c.id, name: c.name }));
    const roles = guild.roles.cache.filter(r => r.name !== '@everyone').map(r => ({ id: r.id, name: r.name }));

    const config = {
        verify: await db.get(`verify_role_${guild.id}`),
        vText: await db.get(`verify_text_${guild.id}`) || "Klik untuk verif",
        lvlChan: await db.get(`lvl_channel_${guild.id}`),
        lvlStatus: await db.get(`lvl_status_${guild.id}`),
        welcome: await db.get(`welcome_${guild.id}`) || { channel: "", message: "Selamat datang {user}!" },
        goodbye: await db.get(`goodbye_${guild.id}`) || { channel: "", message: "{user} keluar." }
    };

    res.render('dashboard', { user: req.session.user, guild, config, channels, roles, isPremium });
});

// API SAVE
app.post('/save/:id/:type', async (req, res) => {
    const { id, type } = req.params;
    if (type === 'verify') {
        await db.set(`verify_role_${id}`, req.body.role_id);
        if (PREMIUM_USERS.includes(req.session.user.id)) await db.set(`verify_text_${id}`, req.body.text);
    } else if (type === 'level') {
        await db.set(`lvl_channel_${id}`, req.body.channel_id);
        await db.set(`lvl_status_${id}`, req.body.status === 'on');
    } else if (type === 'welcome') {
        await db.set(`welcome_${id}`, { channel: req.body.channel, message: req.body.msg });
        await db.set(`goodbye_${id}`, { channel: req.body.channel_out, message: req.body.msg_out });
    }
    res.redirect(`/dashboard/${id}`);
});

//list
app.listen(3000, () => {
    console.log("✅ WEBSITE: Dashboard AILy Aktif!");
    console.log("🔗 URL Lokal: http://localhost:3000");
    console.log("🌍 URL Publik: https://aily-bot-assistant.loca.lt");
});