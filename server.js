require('dotenv').config();
const express = require('express');
const path = require('path');
const { saveMovieReview, listMovieReviews } = require('./firebase');

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.post('/submit-review', async (req, res) => {
    const {
        username,
        movieId,
        imdbId,
        tmdbId,
        title,
        year,
        discordUserId,
        rating,
        review,
        source
    } = req.body;

    const effectiveMovieId = String(movieId || imdbId || (tmdbId ? `tmdb:${tmdbId}` : '')).trim();

    if (!username || !effectiveMovieId || rating === undefined || rating === null || !review) {
        return res.status(400).send('Please provide username, movie ID, rating, and review.');
    }

    if (String(review).length > 300) {
        return res.status(400).send('Review must be less than 300 characters.');
    }

    const numericRating = parseFloat(rating);
    if (isNaN(numericRating) || numericRating < 0 || numericRating > 5) {
        return res.status(400).send('Rating must be a number between 0 and 5.');
    }

    try {
        await saveMovieReview({
            username,
            discordUserId,
            movieId: effectiveMovieId,
            imdbId,
            tmdbId,
            title,
            year,
            rating: numericRating,
            review,
            source: source || 'web'
        });
        res.status(200).send('Review submitted successfully!');
    } catch (err) {
        console.error('[602movies] Failed to save review:', err);
        res.status(500).send('Failed to save review.');
    }
});

app.get('/reviews', async (req, res) => {
    const { movieId, imdbId, tmdbId, discordUserId } = req.query;
    try {
        const results = await listMovieReviews({
            movieId: movieId ? String(movieId) : undefined,
            imdbId: imdbId ? String(imdbId) : undefined,
            tmdbId: tmdbId ? String(tmdbId) : undefined,
            discordUserId: discordUserId ? String(discordUserId) : undefined
        });
        res.json(results);
    } catch (err) {
        console.error('[602movies] Failed to list reviews:', err);
        res.status(500).json({ error: 'Failed to fetch reviews.' });
    }
});

if (require.main === module) {
    app.listen(port, () => {
        console.log(`Server listening on port ${port}`);
    });
}

module.exports = app;
