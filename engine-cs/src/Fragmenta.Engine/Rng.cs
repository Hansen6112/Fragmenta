using System;

namespace Fragmenta.Engine
{
    /// <summary>
    /// The seeded random numbers. The same generator (mulberry32) as
    /// tools/tests/seed_rng.js, so one seed gives the same rolls in both games.
    /// </summary>
    public sealed class Rng
    {
        private uint _state;

        public Rng(uint seed) => _state = seed;

        /// <summary>How many numbers have been used. Tests compare it with the JavaScript game.</summary>
        public int Draws { get; private set; }

        /// <summary>JavaScript's Math.random(): from 0 up to, but not including, 1.</summary>
        public double Next()
        {
            Draws++;
            unchecked
            {
                _state += 0x6D2B79F5;
                uint t = (_state ^ (_state >> 15)) * (1 | _state);
                t = (t + (t ^ (t >> 7)) * (61 | t)) ^ t;
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }

        /// <summary>A whole number from min to max, both included.</summary>
        /// <summary>The same between numbers that aren't whole: a whole step up from `min`.</summary>
        public double Between(double min, double max) => Math.Floor(Next() * (max - min + 1)) + min;

        public int Int(double min, double max) => (int)(Math.Floor(Next() * (max - min + 1)) + min);

        /// <summary>A position in a list of this length.</summary>
        public int Index(int count) => (int)Math.Floor(Next() * count);
    }
}
