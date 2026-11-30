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

        public static void SpawnMuzzleFlash(Vector2 position, Vector2 direction)
        {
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
