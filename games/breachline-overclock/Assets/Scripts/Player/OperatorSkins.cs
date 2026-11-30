using System;
using System.Collections.Generic;
using UnityEngine;

namespace Breachline.Player
{
    [Serializable]
    public struct OperatorSkin
    {
        public string Id;
        public string Name;
        public Color Team0Tint;
        public Color Team1Tint;
    }

    public static class OperatorSkins
    {
        private static readonly List<OperatorSkin> Skins = new List<OperatorSkin>
        {
            new OperatorSkin
            {
                Id = "standard",
                Name = "Standard Ops",
                Team0Tint = new Color(0.231f, 0.510f, 0.965f, 1f), // Tactical Blue
                Team1Tint = new Color(0.937f, 0.267f, 0.267f, 1f)  // Tactical Crimson
            },
            new OperatorSkin
            {
                Id = "ghost",
                Name = "Night Ghost",
                Team0Tint = new Color(0.278f, 0.365f, 0.486f, 1f), // Slate Steel
                Team1Tint = new Color(0.455f, 0.278f, 0.329f, 1f)  // Dark Burgundy
            },
            new OperatorSkin
            {
                Id = "gold",
                Name = "Vext Elite",
                Team0Tint = new Color(0.961f, 0.620f, 0.043f, 1f), // Tactical Amber Gold
                Team1Tint = new Color(0.918f, 0.345f, 0.047f, 1f)  // Burnished Copper
            },
            new OperatorSkin
            {
                Id = "arctic",
                Name = "Arctic Spec",
                Team0Tint = new Color(0.749f, 0.859f, 0.996f, 1f), // Ice Blue
                Team1Tint = new Color(0.996f, 0.792f, 0.792f, 1f)  // Frost Crimson
            }
        };

        public static IReadOnlyList<OperatorSkin> All => Skins;

        public static OperatorSkin GetByIndex(int index)
        {
            if (index < 0 || index >= Skins.Count) return Skins[0];
            return Skins[index];
        }

        public static Color ResolveColor(int skinIndex, int teamId)
        {
            var skin = GetByIndex(skinIndex);
            return teamId == 0 ? skin.Team0Tint : skin.Team1Tint;
        }
    }
}
