using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Carte adaptée au format : 3v3 (et moins) = petite, 4v4 = moyenne, 5v5 = grande avec plus de couverts.
    /// Appliquée localement sur chaque machine à partir de la taille d'équipe (identique partout).
    /// </summary>
    public static class ArenaLayout
    {
        private const float BaseW = 54f, BaseH = 34f;
        private struct Orig { public Transform T; public Vector3 Pos; public Vector3 Scale; }
        private static readonly List<Orig> Originals = new List<Orig>();
        private static readonly List<GameObject> Extras = new List<GameObject>();
        private static SpriteRenderer _grid;
        private static Vector2 _gridSize;
        private static bool _captured;

        public static int AppliedFor { get; private set; } = -1;
        public static int SelectedMap { get; set; }
        private static int _appliedMap = -1;
        public static float ScaleX { get; private set; } = 1f;
        public static float ScaleY { get; private set; } = 1f;
        /// <summary>Demi-dimensions de la carte (caméra).</summary>
        public static Vector2? HalfExtents { get; private set; }
        public static string Label { get; private set; } = "standard";

        public static (float sx, float sy, string label) For(int teamSize)
        {
            if (teamSize <= 3) return (0.8f, 0.8f, "petite (3v3)");
            if (teamSize == 4) return (0.92f, 0.92f, "moyenne (4v4)");
            return (1.15f, 1.12f, "grande (5v5)");
        }

        private static bool IsMapObject(string n) =>
            n.StartsWith("Wall_") || n.StartsWith("Bulkhead_") || n.StartsWith("Mid_") || n.StartsWith("SiteA_") || n.StartsWith("SiteB_")
            || (n.StartsWith("Floor_") && n != "Floor_Grid") || n.StartsWith("Site_") || n.StartsWith("Team0Spawn") || n.StartsWith("Team1Spawn") || n == "Shadow";

        private static void Capture()
        {
            if (_captured) return;
            _captured = true;
            Originals.Clear();
            foreach (var root in UnityEngine.SceneManagement.SceneManager.GetActiveScene().GetRootGameObjects())
            {
                if (root.name == "Floor_Grid") { _grid = root.GetComponent<SpriteRenderer>(); if (_grid != null) _gridSize = _grid.size; continue; }
                if (!IsMapObject(root.name)) continue;
                Originals.Add(new Orig { T = root.transform, Pos = root.transform.position, Scale = root.transform.localScale });
            }
        }

        public static void Apply(int teamSize)
        {
            if (teamSize <= 0 || (teamSize == AppliedFor && SelectedMap == _appliedMap)) return;
            Capture();
            _appliedMap = SelectedMap;
            AppliedFor = teamSize;

            if (SelectedMap == 1)
            {
                Transform wallTpl = null, crateTpl = null;
                foreach (var o in Originals)
                {
                    if (o.T == null) continue;
                    string n = o.T.name;
                    bool keep = n.StartsWith("Site_") || n.StartsWith("Team");
                    if (wallTpl == null && n.StartsWith("Wall_")) wallTpl = o.T;
                    if (crateTpl == null && n.StartsWith("SiteA_Crate")) crateTpl = o.T;
                    o.T.gameObject.SetActive(keep);
                    if (n == "Team0Spawn") o.T.position = new Vector3(-27f, 0f, 0f);
                    else if (n == "Team1Spawn") o.T.position = new Vector3(27f, 0f, 0f);
                    else if (n == "Site_A") o.T.position = new Vector3(-6f, 2f, 0f);
                    else if (n == "Site_B") o.T.position = new Vector3(6f, HouseMapBuilder.FloorOffsetY + 2f, 0f);
                }
                foreach (var e in Extras) if (e != null) Object.Destroy(e);
                Extras.Clear();
                if (_grid != null) _grid.size = new Vector2(HouseMapBuilder.MapW, HouseMapBuilder.MapH);
                HouseMapBuilder.Build(wallTpl, crateTpl);
                ScaleX = 1f; ScaleY = 1f; Label = "Maison (2 étages)";
                HalfExtents = new Vector2(HouseMapBuilder.MapW * 0.5f + 1f, HouseMapBuilder.MapH * 0.5f + 1f);
                Physics2D.SyncTransforms();
                Debug.Log($"[Carte] {Label} : {HouseMapBuilder.MapW:0} × {HouseMapBuilder.MapH:0} (2 étages)");
                return;
            }

            HouseMapBuilder.DestroyCurrent();
            var (sx, sy, label) = For(teamSize);
            ScaleX = sx; ScaleY = sy; Label = label;
            foreach (var o in Originals)
            {
                if (o.T == null) continue;
                o.T.gameObject.SetActive(true);
                o.T.position = new Vector3(o.Pos.x * sx, o.Pos.y * sy, o.Pos.z);
                bool point = o.T.name.StartsWith("Site_") || o.T.name.StartsWith("Team");
                if (!point) o.T.localScale = new Vector3(o.Scale.x * sx, o.Scale.y * sy, o.Scale.z);
            }
            if (_grid != null) _grid.size = new Vector2(_gridSize.x * sx, _gridSize.y * sy);
            foreach (var e in Extras) if (e != null) Object.Destroy(e);
            Extras.Clear();
            // Grande carte : couverts supplémentaires dans les grands espaces (positions de la carte de base, puis mises à l'échelle)
            if (teamSize >= 5)
            {
                foreach (float s in new[] { -1f, 1f })
                {
                    AddCrate(new Vector2(s * 11.5f, 0f), new Vector2(1.6f, 2.6f));
                    AddCrate(new Vector2(s * 10f, 14.6f), new Vector2(2.2f, 1.3f));
                    AddCrate(new Vector2(s * 10f, -14.6f), new Vector2(2.2f, 1.3f));
                    AddCrate(new Vector2(s * 21f, 12.6f), new Vector2(1.6f, 1.6f));
                    AddCrate(new Vector2(s * 21f, -12.6f), new Vector2(1.6f, 1.6f));
                }
            }
            HalfExtents = new Vector2(BaseW * 0.5f * sx + 0.5f, BaseH * 0.5f * sy + 0.5f);
            Physics2D.SyncTransforms();
            Debug.Log($"[Carte] {label} : {BaseW * sx:0} × {BaseH * sy:0}");
        }

        private static void AddCrate(Vector2 basePos, Vector2 size)
        {
            Transform template = null;
            foreach (var o in Originals) if (o.T != null && o.T.name.StartsWith("SiteA_Crate")) { template = o.T; break; }
            if (template == null) return;
            var go = Object.Instantiate(template.gameObject);
            go.name = "Extra_Crate";
            go.transform.position = new Vector3(basePos.x * ScaleX, basePos.y * ScaleY, 0f);
            go.transform.localScale = new Vector3(size.x, size.y, 1f);
            Extras.Add(go);
        }
    }
}
