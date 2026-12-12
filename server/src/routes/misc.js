'use strict';

const express = require('express');
const { getProvinces } = require('../lib/provinces');
const { HttpError } = require('../lib/http');

// /api/provinces, /api/tags, /api/geocode/*
module.exports = function miscRoutes({ db, geocoder }) {
  const router = express.Router();

  router.get('/provinces', (req, res) => {
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(getProvinces());
  });

  router.get('/tags', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT t.name, COUNT(pt.place_id) AS count FROM tags t
           JOIN place_tags pt ON pt.tag_id = t.id
           GROUP BY t.id ORDER BY count DESC, t.name COLLATE NOCASE`
        )
        .all()
    );
  });

  router.get('/geocode/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (
      req.query.lat === undefined || req.query.lng === undefined ||
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      Math.abs(lat) > 90 || Math.abs(lng) > 180
    ) {
      throw new HttpError(400, 'Toạ độ không hợp lệ');
    }
    try {
      res.json(await geocoder.reverse(lat, lng));
    } catch {
      throw new HttpError(502, 'Không kết nối được dịch vụ bản đồ (Nominatim)');
    }
  });

  router.get('/geocode/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) return res.json([]);
    if (q.length > 200) throw new HttpError(400, 'Từ khoá quá dài');
    try {
      res.json(await geocoder.search(q));
    } catch {
      throw new HttpError(502, 'Không kết nối được dịch vụ bản đồ (Nominatim)');
    }
  });

  return router;
};
