using System.Collections.Generic;
using Breachline.Player;
using UnityEngine;

namespace Breachline.Game
{
    /// <summary>
    /// Carte « Maison » à 2 étages (RDC à Y=0, 1er Étage à Y=+100) avec escaliers bidirectionnels et trappes de descente.
    /// </summary>
    public static class HouseMapBuilder
    {
        public const float FloorOffsetY = 100f;
        public const float MapW = 64f;
        public const float MapH = 42f;

        private static GameObject _root;

        public static int FloorOf(Vector2 pos) => pos.y > 50f ? 1 : 0;

        public static void DestroyCurrent()
        {
            if (_root != null)
            {
                Object.Destroy(_root);
                _root = null;
            }
        }

        public static void Build(Transform templateWall, Transform templateCrate)
        {
            DestroyCurrent();
            _root = new GameObject("HouseMapRoot");

            // 1. RDC (Y = 0)
            BuildFloor(0f, templateWall, templateCrate, isUpper: false);

            // 2. 1er Étage (Y = +100)
            BuildFloor(FloorOffsetY, templateWall, templateCrate, isUpper: true);

            // 3. Escaliers bidirectionnels (RDC <-> 1er Étage)
            SpawnStairPair(new Vector2(-14f, 13f), "Escalier Nord");
            SpawnStairPair(new Vector2(14f, -13f), "Escalier Sud");

            // 4. Trappes de descente (1er Étage -> RDC uniquement)
            SpawnDropHatch(new Vector2(-6f, FloorOffsetY + 2f), "Trappe Salon");
            SpawnDropHatch(new Vector2(6f, FloorOffsetY - 2f), "Trappe Couloir");

            Physics2D.SyncTransforms();
        }

        private static void BuildFloor(float yOff, Transform wallTpl, Transform crateTpl, bool isUpper)
        {
            float hw = MapW * 0.5f;
            float hh = MapH * 0.5f;

            // Murs extérieurs de la maison
            Wall(wallTpl, new Vector2(0f, yOff + hh), new Vector2(MapW + 1f, 1f));
            Wall(wallTpl, new Vector2(0f, yOff - hh), new Vector2(MapW + 1f, 1f));
            Wall(wallTpl, new Vector2(-hw, yOff), new Vector2(1f, MapH + 1f));
            Wall(wallTpl, new Vector2(hw, yOff), new Vector2(1f, MapH + 1f));

            // Cloisons intérieures (grandes pièces reliées par des portes larges de 4u)
            // Séparation verticale Ouest (X = -18)
            Wall(wallTpl, new Vector2(-18f, yOff + 11.5f), new Vector2(0.8f, 18f));
            Wall(wallTpl, new Vector2(-18f, yOff - 11.5f), new Vector2(0.8f, 18f));

            // Séparation verticale Est (X = 18)
            Wall(wallTpl, new Vector2(18f, yOff + 11.5f), new Vector2(0.8f, 18f));
            Wall(wallTpl, new Vector2(18f, yOff - 11.5f), new Vector2(0.8f, 18f));

            // Couloir central horizontal (Y = +7 et Y = -7) avec ouvertures de passage
            Wall(wallTpl, new Vector2(-11f, yOff + 7f), new Vector2(10f, 0.8f));
            Wall(wallTpl, new Vector2(11f, yOff + 7f), new Vector2(10f, 0.8f));
            Wall(wallTpl, new Vector2(-11f, yOff - 7f), new Vector2(10f, 0.8f));
            Wall(wallTpl, new Vector2(11f, yOff - 7f), new Vector2(10f, 0.8f));

            // Cloison centrale (Salon / Bureau au RDC, Chambre / Mezzanine à l'étage)
            Wall(wallTpl, new Vector2(0f, yOff + 14.5f), new Vector2(0.8f, 12f));
            Wall(wallTpl, new Vector2(0f, yOff - 14.5f), new Vector2(0.8f, 12f));

            // Couverts tactiques (caisses / tables / îlots)
            if (isUpper)
            {
                Crate(crateTpl, new Vector2(-9f, yOff), new Vector2(2.2f, 1.4f));
                Crate(crateTpl, new Vector2(9f, yOff), new Vector2(2.2f, 1.4f));
                Crate(crateTpl, new Vector2(-25f, yOff + 10f), new Vector2(2.0f, 2.0f));
                Crate(crateTpl, new Vector2(25f, yOff - 10f), new Vector2(2.0f, 2.0f));
                Crate(crateTpl, new Vector2(0f, yOff), new Vector2(2.4f, 2.4f));
            }
            else
            {
                Crate(crateTpl, new Vector2(-10f, yOff + 2f), new Vector2(2.0f, 1.6f));
                Crate(crateTpl, new Vector2(10f, yOff - 2f), new Vector2(2.0f, 1.6f));
                Crate(crateTpl, new Vector2(-24f, yOff - 9f), new Vector2(2.2f, 1.6f));
                Crate(crateTpl, new Vector2(24f, yOff + 9f), new Vector2(2.2f, 1.6f));
                Crate(crateTpl, new Vector2(-2f, yOff), new Vector2(1.8f, 2.8f));
            }
        }

        private static void Wall(Transform tpl, Vector2 pos, Vector2 size)
        {
            if (tpl == null) return;
            var go = Object.Instantiate(tpl.gameObject, _root.transform);
            go.name = "House_Wall";
            go.SetActive(true);
            go.transform.position = new Vector3(pos.x, pos.y, 0f);
            go.transform.localScale = new Vector3(size.x, size.y, 1f);
        }

        private static void Crate(Transform tpl, Vector2 pos, Vector2 size)
        {
            if (tpl == null) return;
            var go = Object.Instantiate(tpl.gameObject, _root.transform);
            go.name = "House_Crate";
            go.SetActive(true);
            go.transform.position = new Vector3(pos.x, pos.y, 0f);
            go.transform.localScale = new Vector3(size.x, size.y, 1f);
        }

        private static void SpawnStairPair(Vector2 rdcPos, string label)
        {
            var upPos = new Vector2(rdcPos.x, rdcPos.y + FloorOffsetY);
            CreatePortal(rdcPos, upPos, label + "_RDC", new Color(0.96f, 0.62f, 0.04f, 0.55f), new Vector2(2.6f, 2.6f));
            CreatePortal(upPos, rdcPos, label + "_Etage", new Color(0.96f, 0.62f, 0.04f, 0.55f), new Vector2(2.6f, 2.6f));
        }

        private static void SpawnDropHatch(Vector2 upperPos, string label)
        {
            var landPos = new Vector2(upperPos.x, upperPos.y - FloorOffsetY);
            CreatePortal(upperPos, landPos, label + "_Trappe", new Color(0.18f, 0.82f, 0.95f, 0.55f), new Vector2(2.2f, 2.2f));
            // Marqueur visuel d'atterrissage au RDC (sans téléporteur)
            var marker = new GameObject(label + "_Atterrissage", typeof(SpriteRenderer));
            marker.transform.SetParent(_root.transform, false);
            marker.transform.position = new Vector3(landPos.x, landPos.y, 0.05f);
            marker.transform.localScale = new Vector3(2.2f, 2.2f, 1f);
            var sr = marker.GetComponent<SpriteRenderer>();
            sr.sprite = SquareSprite();
            sr.color = new Color(0.18f, 0.82f, 0.95f, 0.16f);
            sr.sortingOrder = -2;
        }

        private static void CreatePortal(Vector2 pos, Vector2 dest, string name, Color tint, Vector2 size)
        {
            var go = new GameObject(name, typeof(SpriteRenderer), typeof(BoxCollider2D), typeof(VerticalPortal2D));
            go.transform.SetParent(_root.transform, false);
            go.transform.position = new Vector3(pos.x, pos.y, 0.05f);
            go.transform.localScale = new Vector3(size.x, size.y, 1f);

            var sr = go.GetComponent<SpriteRenderer>();
            sr.sprite = SquareSprite();
            sr.color = tint;
            sr.sortingOrder = -1;

            var col = go.GetComponent<BoxCollider2D>();
            col.isTrigger = true;

            var portal = go.GetComponent<VerticalPortal2D>();
            portal.Destination = dest;
        }

        private static Sprite _sq;
        private static Sprite SquareSprite()
        {
            if (_sq != null) return _sq;
            var tex = new Texture2D(1, 1);
            tex.SetPixel(0, 0, Color.white);
            tex.Apply();
            _sq = Sprite.Create(tex, new Rect(0, 0, 1, 1), new Vector2(0.5f, 0.5f), 1f);
            return _sq;
        }
    }

    /// <summary>Déclencheur d'escalier ou de trappe verticale avec cooldown anti-boucle.</summary>
    public class VerticalPortal2D : MonoBehaviour
    {
        public Vector2 Destination;
        private static readonly Dictionary<int, float> Cooldowns = new Dictionary<int, float>();
        private static readonly List<VerticalPortal2D> Active = new List<VerticalPortal2D>();
        /// <summary>Half a portal, plus the distance walked between two position updates.</summary>
        private const float LinkRadius = 3f;

        private void OnEnable() => Active.Add(this);
        private void OnDisable() => Active.Remove(this);

        /// <summary>True when a portal explains a jump between these two positions.</summary>
        public static bool Links(Vector2 from, Vector2 to)
        {
            foreach (var portal in Active)
                if (Vector2.Distance(from, portal.transform.position) <= LinkRadius && Vector2.Distance(to, portal.Destination) <= LinkRadius) return true;
            return false;
        }

        private void OnTriggerEnter2D(Collider2D other)
        {
            var player = other.GetComponentInParent<NetworkPlayerController2D>();
            if (player == null || !player.IsAlive.Value) return;
            int id = player.GetInstanceID();
            if (Cooldowns.TryGetValue(id, out float until) && Time.unscaledTime < until) return;
            Cooldowns[id] = Time.unscaledTime + 0.85f;

            var rb = player.GetComponent<Rigidbody2D>();
            if (rb != null) rb.position = Destination;
            player.transform.position = new Vector3(Destination.x, Destination.y, player.transform.position.z);
        }
    }
}
