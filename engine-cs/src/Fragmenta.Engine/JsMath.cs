using System;

namespace Fragmenta.Engine
{
    /// <summary>Arithmetic that must behave as it does in JavaScript.</summary>
    public static class JsMath
    {
        /// <summary>
        /// JavaScript's Math.round: halves go up. C#'s own Math.Round sends
        /// halves to the nearest even number, which gives different damage.
        /// </summary>
        public static int Round(double value)
        {
            double floor = Math.Floor(value);
            return (int)(value - floor >= 0.5 ? floor + 1 : floor);
        }

        public static double Clamp(double value, double min, double max) => Math.Max(min, Math.Min(max, value));
    }
}
