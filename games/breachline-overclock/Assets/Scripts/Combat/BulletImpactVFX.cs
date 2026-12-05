using UnityEngine;

namespace Breachline.Combat
{
    /// <summary>
    /// Spawns lightweight procedural 2D particle sparks for muzzle flashes and bullet impacts.
    /// </summary>
    public static class BulletImpactVFX
    {
        private static Material _defaultMat;

        private static Material GetSpriteMaterial()
        {
            if (_defaultMat == null)
            {
                _defaultMat = new Material(Shader.Find("Sprites/Default"));
            }
            return _defaultMat;
        }

        private static Material _glowMat;

        /// <summary>Matériau à dégradé radial doux (sinon une particule large est un carré).</summary>
        private static Material GetGlowMaterial()
        {
            if (_glowMat != null) return _glowMat;
            const int n = 64;
            var tex = new Texture2D(n, n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            var px = new Color[n * n];
            for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++)
                {
                    float dx = (x + 0.5f) / n * 2f - 1f, dy = (y + 0.5f) / n * 2f - 1f;
                    float a = Mathf.Clamp01(1f - Mathf.Sqrt(dx * dx + dy * dy));
                    px[y * n + x] = new Color(1f, 1f, 1f, a * a);
                }
            tex.SetPixels(px);
            tex.Apply();
            _glowMat = new Material(Shader.Find("Sprites/Default")) { mainTexture = tex };
            return _glowMat;
        }

        public static void SpawnImpact(Vector2 position, Vector2 normal, bool hitPlayer)
        {
            var go = new GameObject("ImpactVFX");
            go.transform.position = new Vector3(position.x, position.y, 0f);
            float angle = Mathf.Atan2(normal.y, normal.x) * Mathf.Rad2Deg;
            go.transform.rotation = Quaternion.Euler(0f, 0f, angle);

            var ps = go.AddComponent<ParticleSystem>();
            var main = ps.main;
            main.duration = 0.25f;
            main.loop = false;
            main.startLifetime = new ParticleSystem.MinMaxCurve(0.10f, 0.22f);
            main.startSpeed = new ParticleSystem.MinMaxCurve(3.5f, 8.5f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.08f, 0.16f);
            main.startColor = hitPlayer
                ? new ParticleSystem.MinMaxGradient(new Color(1f, 0.30f, 0.30f, 1f), new Color(1f, 0.70f, 0.40f, 1f))
                : new ParticleSystem.MinMaxGradient(new Color(1f, 0.90f, 0.55f, 1f), new Color(0.96f, 0.62f, 0.04f, 1f));
            main.stopAction = ParticleSystemStopAction.Destroy;

            var emission = ps.emission;
            emission.enabled = true;
            emission.SetBursts(new[] { new ParticleSystem.Burst(0f, hitPlayer ? (short)10 : (short)7) });
            emission.rateOverTime = 0f;

            var shape = ps.shape;
            shape.enabled = true;
            shape.shapeType = ParticleSystemShapeType.Cone;
            shape.angle = 38f;
            shape.radius = 0.05f;

            var renderer = go.GetComponent<ParticleSystemRenderer>();
            renderer.sharedMaterial = GetSpriteMaterial();
            renderer.sortingOrder = 6;

            ps.Play();
        }

        /// <summary>Éclat à la mort d'un joueur : anneau d'éclats à la couleur de l'équipe + flash blanc.</summary>
        public static void SpawnDeath(Vector2 position, Color teamColor)
        {
            var go = new GameObject("DeathVFX");
            go.transform.position = new Vector3(position.x, position.y, 0f);

            var ps = go.AddComponent<ParticleSystem>();
            var main = ps.main;
            main.duration = 0.5f;
            main.loop = false;
            main.startLifetime = new ParticleSystem.MinMaxCurve(0.25f, 0.55f);
            main.startSpeed = new ParticleSystem.MinMaxCurve(2.5f, 7f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.10f, 0.24f);
            main.startColor = new ParticleSystem.MinMaxGradient(teamColor, Color.white);
            main.stopAction = ParticleSystemStopAction.Destroy;

            var emission = ps.emission;
            emission.enabled = true;
            emission.SetBursts(new[] { new ParticleSystem.Burst(0f, (short)26) });
            emission.rateOverTime = 0f;

            var shape = ps.shape;
            shape.enabled = true;
            shape.shapeType = ParticleSystemShapeType.Circle;
            shape.radius = 0.15f;

            var size = ps.sizeOverLifetime;
            size.enabled = true;
            size.size = new ParticleSystem.MinMaxCurve(1f, AnimationCurve.Linear(0f, 1f, 1f, 0f));

            var renderer = go.GetComponent<ParticleSystemRenderer>();
            renderer.sharedMaterial = GetSpriteMaterial();
            renderer.sortingOrder = 6;
            ps.Play();

            SpawnGlow(position, 1.6f, new Color(1f, 1f, 1f, 0.8f), 0.12f);
        }

        /// <summary>Halo bref (une particule large) pour les flashs.</summary>
        private static void SpawnGlow(Vector2 position, float size, Color color, float life)
        {
            var go = new GameObject("GlowVFX");
            go.transform.position = new Vector3(position.x, position.y, 0f);
            var ps = go.AddComponent<ParticleSystem>();
            var main = ps.main;
            main.duration = life;
            main.loop = false;
            main.startLifetime = life;
            main.startSpeed = 0f;
            main.startSize = size;
            main.startColor = color;
            main.stopAction = ParticleSystemStopAction.Destroy;
            var emission = ps.emission;
            emission.enabled = true;
            emission.SetBursts(new[] { new ParticleSystem.Burst(0f, (short)1) });
            emission.rateOverTime = 0f;
            var shape = ps.shape;
            shape.enabled = false;
            var col = ps.colorOverLifetime;
            col.enabled = true;
            var grad = new Gradient();
            grad.SetKeys(new[] { new GradientColorKey(Color.white, 0f), new GradientColorKey(Color.white, 1f) },
                new[] { new GradientAlphaKey(1f, 0f), new GradientAlphaKey(0f, 1f) });
            col.color = grad;
            var renderer = go.GetComponent<ParticleSystemRenderer>();
            renderer.sharedMaterial = GetGlowMaterial();
            renderer.sortingOrder = 6;
            ps.Play();
        }

        public static void SpawnMuzzleFlash(Vector2 position, Vector2 direction)
        {
            SpawnGlow(position + direction.normalized * 0.1f, 0.55f, new Color(1f, 0.85f, 0.45f, 0.9f), 0.06f);
            var go = new GameObject("MuzzleFlashVFX");
            go.transform.position = new Vector3(position.x, position.y, 0f);
            float angle = Mathf.Atan2(direction.y, direction.x) * Mathf.Rad2Deg;
            go.transform.rotation = Quaternion.Euler(0f, 0f, angle);

            var ps = go.AddComponent<ParticleSystem>();
            var main = ps.main;
            main.duration = 0.10f;
            main.loop = false;
            main.startLifetime = 0.08f;
            main.startSpeed = new ParticleSystem.MinMaxCurve(4f, 7f);
            main.startSize = new ParticleSystem.MinMaxCurve(0.10f, 0.18f);
            main.startColor = new Color(1f, 0.92f, 0.60f, 0.95f);
            main.stopAction = ParticleSystemStopAction.Destroy;

            var emission = ps.emission;
            emission.enabled = true;
            emission.SetBursts(new[] { new ParticleSystem.Burst(0f, (short)4) });
            emission.rateOverTime = 0f;

            var shape = ps.shape;
            shape.enabled = true;
            shape.shapeType = ParticleSystemShapeType.Cone;
            shape.angle = 18f;
            shape.radius = 0.02f;

            var renderer = go.GetComponent<ParticleSystemRenderer>();
            renderer.sharedMaterial = GetSpriteMaterial();
            renderer.sortingOrder = 6;

            ps.Play();
        }
    }
}
