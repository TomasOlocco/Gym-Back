const router = require('express').Router();
const { authenticate, requireRol } = require('../middleware/auth');
const { ah } = require('../lib/http');
const { getConfig, setConfig } = require('../lib/config');

// GET /config — datos públicos del gimnasio (se usan también en el login)
router.get('/', ah(async (req, res) => res.json(await getConfig())));

// PUT /config — sólo admin
router.put('/', authenticate, requireRol(), ah(async (req, res) => res.json(await setConfig(req.body || {}))));

module.exports = router;
