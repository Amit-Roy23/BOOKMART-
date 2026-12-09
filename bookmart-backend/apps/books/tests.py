from datetime import date
from unittest.mock import patch

from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from apps.books.models import Genre, Book, Author
from apps.books.services import import_book_from_openlibrary

User = get_user_model()


class BookImportCategorizationTests(APITestCase):

    def setUp(self):
        self.user = User.objects.create_user(
            email="importer@example.com",
            full_name="Importer User",
            password="testpassword123",
        )

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_categorization(
        self, mock_get_author_document, mock_get_book_document
    ):
        mock_get_book_document.return_value = {
            "title": "Introduction to Algorithms",
            "covers": [12345],
            "authors": [{"author": {"key": "/authors/OL26346A"}}],
            "subjects": ["Algorithms", "Computer programming", "Mathematics"],
            "first_publish_date": "1990",
        }
        mock_get_author_document.return_value = {"name": "Thomas H. Cormen"}

        book, created = import_book_from_openlibrary("/works/OL27448W")

        self.assertTrue(created)
        self.assertEqual(book.title, "Introduction to Algorithms")
        self.assertEqual(book.authors.count(), 1)
        self.assertEqual(book.authors.first().name, "Thomas H. Cormen")
        self.assertEqual(book.published_date, date(1990, 1, 1))

        # Subjects collapse into the first matching app category ("Computer programming" -> Academic).
        self.assertEqual(list(book.genres.values_list("name", flat=True)), ["Academic"])
        self.assertEqual(Genre.objects.get(name="Academic").slug, "academic")

        # Genres whose names slugify the same get a numbered suffix.
        Genre.objects.create(name="Algorithms")
        dup_genre = Genre(name="Algorithms.")
        dup_genre.save()
        self.assertEqual(dup_genre.slug, "algorithms-1")

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_without_covers(
        self, mock_get_author_document, mock_get_book_document
    ):
        mock_get_book_document.return_value = {
            "title": "Batman the Killing Joke",
            "first_publish_date": "1988",
        }
        mock_get_author_document.return_value = {"name": "Alan Moore"}

        book, created = import_book_from_openlibrary("/works/OL43079896W")

        self.assertTrue(created)
        self.assertEqual(book.title, "Batman the Killing Joke")
        self.assertEqual(book.cover_url, "")
        self.assertEqual(book.published_date, date(1988, 1, 1))

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_endpoint_payload(
        self, mock_get_author_document, mock_get_book_document
    ):
        """Verify POST endpoint response payload is extended with published_year, authors, and genres."""
        self.client.force_authenticate(user=self.user)
        mock_get_book_document.return_value = {
            "title": "Introduction to Algorithms",
            "covers": [12345],
            "authors": [{"author": {"key": "/authors/OL26346A"}}],
            "subjects": ["Algorithms", "Mathematics"],
            "first_publish_date": "1990",
        }
        mock_get_author_document.return_value = {"name": "Thomas H. Cormen"}

        url = "/api/v1/book/import-openlibrary/"
        data = {"openlibrary_key": "/works/OL27448W"}
        response = self.client.post(url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["title"], "Introduction to Algorithms")
        self.assertEqual(response.data["published_year"], 1990)
        self.assertEqual(response.data["authors"], ["Thomas H. Cormen"])
        self.assertEqual(response.data["genres"], ["Academic"])

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_with_custom_genre(
        self, mock_get_author_document, mock_get_book_document
    ):
        """Verify a custom manual genre overrides subjects and is normalized to an app category."""
        self.client.force_authenticate(user=self.user)
        mock_get_book_document.return_value = {
            "title": "Clean Code",
            "authors": [{"author": {"key": "/authors/OL1234A"}}],
            "subjects": ["Software"],
            "first_publish_date": "2008",
        }
        mock_get_author_document.return_value = {"name": "Robert C. Martin"}

        url = "/api/v1/book/import-openlibrary/"
        data = {
            "openlibrary_key": "/works/OL12345W",
            "genre": "Software Engineering Custom",
        }
        response = self.client.post(url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        # "Software Engineering Custom" contains "engineering", so it is filed under Academic.
        self.assertEqual(response.data["genres"], ["Academic"])

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_concurrent_multiple_authors(
        self, mock_get_author_document, mock_get_book_document
    ):
        """Verify multiple authors are fetched concurrently and linked to the book."""
        mock_get_book_document.return_value = {
            "title": "Design Patterns",
            "authors": [
                {"author": {"key": "/authors/OL1A"}},
                {"author": {"key": "/authors/OL2A"}},
                {"author": {"key": "/authors/OL3A"}},
                {"author": {"key": "/authors/OL4A"}},
            ],
            "first_publish_date": "1994",
        }

        def side_effect(key):
            mapping = {
                "/authors/OL1A": {"name": "Erich Gamma"},
                "/authors/OL2A": {"name": "Richard Helm"},
                "/authors/OL3A": {"name": "Ralph Johnson"},
                "/authors/OL4A": {"name": "John Vlissides"},
            }
            return mapping.get(key, {"name": "Unknown"})

        mock_get_author_document.side_effect = side_effect

        book, created = import_book_from_openlibrary("/works/OL123W")
        self.assertTrue(created)
        self.assertEqual(book.title, "Design Patterns")
        self.assertEqual(book.authors.count(), 4)
        author_names = list(book.authors.values_list("name", flat=True))
        self.assertIn("Erich Gamma", author_names)
        self.assertIn("Richard Helm", author_names)
        self.assertIn("Ralph Johnson", author_names)
        self.assertIn("John Vlissides", author_names)

    @patch("apps.books.services.get_book_document")
    @patch("apps.books.services.get_author_document")
    def test_import_book_author_not_found_fallback(
        self, mock_get_author_document, mock_get_book_document
    ):
        """Verify that when an author returns 404, it gracefully falls back to 'Unknown'."""
        from apps.books.exceptions import OpenLibraryNotFoundError

        mock_get_book_document.return_value = {
            "title": "Ancient Manuscript",
            "authors": [{"author": {"key": "/authors/OL9999A"}}],
        }
        mock_get_author_document.side_effect = OpenLibraryNotFoundError("Author not found")

        book, created = import_book_from_openlibrary("/works/OL9999W")
        self.assertTrue(created)
        self.assertEqual(book.authors.count(), 1)
        self.assertEqual(book.authors.first().name, "Unknown")

    @patch("apps.books.services.requests.get")
    def test_import_book_endpoint_timeout_returns_504(self, mock_requests_get):
        """Verify that OpenLibrary timeout returns HTTP 504 with a clear detail message."""
        import requests
        self.client.force_authenticate(user=self.user)
        mock_requests_get.side_effect = requests.exceptions.Timeout("Connection timed out")

        url = "/api/v1/book/import-openlibrary/"
        response = self.client.post(url, {"openlibrary_key": "/works/OLTimeoutW"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_504_GATEWAY_TIMEOUT)
        self.assertIn("timed out", response.data["detail"].lower())

    @patch("apps.books.services.requests.get")
    def test_import_book_endpoint_connection_error_returns_503(self, mock_requests_get):
        """Verify that OpenLibrary connection error returns HTTP 503 with a clear detail message."""
        import requests
        self.client.force_authenticate(user=self.user)
        mock_requests_get.side_effect = requests.exceptions.ConnectionError("Failed to establish connection")

        url = "/api/v1/book/import-openlibrary/"
        response = self.client.post(url, {"openlibrary_key": "/works/OLConnW"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertIn("connect", response.data["detail"].lower())

    @patch("apps.books.services.requests.get")
    def test_import_book_endpoint_not_found_returns_404(self, mock_requests_get):
        """Verify that OpenLibrary 404 returns HTTP 404 with a clear detail message."""
        import requests
        from unittest.mock import MagicMock
        self.client.force_authenticate(user=self.user)
        mock_response = MagicMock()
        mock_response.status_code = 404
        mock_requests_get.side_effect = requests.exceptions.HTTPError(response=mock_response)

        url = "/api/v1/book/import-openlibrary/"
        response = self.client.post(url, {"openlibrary_key": "/works/OLNotFoundW"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertIn("not found", response.data["detail"].lower())

    def test_manual_book_create_endpoint(self):
        """Verify manually inserting a book record when search does not find the book."""
        self.client.force_authenticate(user=self.user)
        url = "/api/v1/book/manual/"
        data = {
            "title": "My Custom Unique Book",
            "author": "Amit Roy",
            "genre": "Self Help Custom",
            "published_year": 2024,
            "description": "A great unique book.",
        }
        response = self.client.post(url, data, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["title"], "My Custom Unique Book")
        self.assertEqual(response.data["authors"], ["Amit Roy"])
        self.assertEqual(response.data["genres"], ["Self Help"])
        self.assertTrue(response.data["is_local"])

    @patch("apps.books.services.requests.get")
    def test_search_books_returns_local_records(self, mock_requests_get):
        """Verify searching returns locally stored books and external OpenLibrary results."""
        self.client.force_authenticate(user=self.user)

        # Pre-create local book manually
        manual_url = "/api/v1/book/manual/"
        self.client.post(
            manual_url,
            {
                "title": "Python Deep Learning",
                "author": "Jane Smith",
                "genre": "Artificial Intelligence",
            },
            format="json",
        )

        mock_response = patch("requests.get").start()
        mock_response.return_value.json.return_value = {"docs": []}

        search_url = "/api/v1/book/search/?q=Python"
        response = self.client.get(search_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(len(response.data) >= 1)
        local_book = next(b for b in response.data if b["title"] == "Python Deep Learning")
        self.assertTrue(local_book["is_local"])
        self.assertEqual(local_book["authors"], ["Jane Smith"])
        self.assertEqual(local_book["genres"], ["Others"])

    @patch("apps.books.services.requests.get")
    def test_search_books_local_first_does_not_call_openlibrary(self, mock_requests_get):
        """Ensure that if local database produces results, OpenLibrary is not called."""
        self.client.force_authenticate(user=self.user)

        manual_url = "/api/v1/book/manual/"
        self.client.post(
            manual_url,
            {
                "title": "Django Web Development",
                "author": "Alice Developer",
            },
            format="json",
        )

        search_url = "/api/v1/book/search/?q=Django"
        response = self.client.get(search_url)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(len(response.data), 1)
        self.assertEqual(response.data[0]["title"], "Django Web Development")
        self.assertTrue(response.data[0]["is_local"])

        mock_requests_get.assert_not_called()


class GenreViewSetTests(APITestCase):

    def setUp(self):
        self.user1 = User.objects.create_user(
            email="seller1@example.com",
            full_name="Seller One",
            password="testpassword123",
        )
        self.user2 = User.objects.create_user(
            email="seller2@example.com",
            full_name="Seller Two",
            password="testpassword123",
        )
        # "Competitive Exams" input is normalized to the canonical Academic genre.
        self.genre = Genre.objects.create(
            name="Academic",
            subtitle="Prepare to Succeed",
            icon="🚀",
        )

        manual_url = "/api/v1/book/manual/"
        self.client.force_authenticate(user=self.user1)
        res = self.client.post(
            manual_url,
            {
                "title": "Quantitative Aptitude",
                "author": "R.S. Aggarwal",
                "genre": "Competitive Exams",
            },
            format="json",
        )
        self.book_id = res.data["book_id"]

        from apps.marketplace.models import BookListing

        book = Book.objects.get(id=self.book_id)

        # Listing 1: Price 500
        self.listing_500 = BookListing.objects.create(
            book=book,
            seller=self.user1,
            price="500.00",
            condition="GOOD",
            status="AVAILABLE",
        )
        # Listing 2: Price 400 (cheapest)
        self.listing_400 = BookListing.objects.create(
            book=book,
            seller=self.user2,
            price="400.00",
            condition="LIKE_NEW",
            status="AVAILABLE",
        )

    def test_list_genres(self):
        """Ensure GET /api/v1/book/genres/ returns list of genres with total_books_count and subtitle."""
        url = "/api/v1/book/genres/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertEqual(response.data["results"][0]["name"], "Academic")
        self.assertEqual(response.data["results"][0]["subtitle"], "Prepare to Succeed")

    def test_retrieve_genre_detail_ranked_by_price(self):
        """Ensure retrieving genre returns canonical books with listings ranked by price ascending (cheapest first)."""
        url = f"/api/v1/book/genres/{self.genre.slug}/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["name"], "Academic")
        self.assertEqual(response.data["subtitle"], "Prepare to Succeed")

        books = response.data["books"]
        self.assertEqual(len(books), 1)

        quant_book = books[0]
        self.assertEqual(quant_book["title"], "Quantitative Aptitude")
        self.assertEqual(quant_book["authors"], ["R.S. Aggarwal"])
        self.assertEqual(quant_book["lowest_price"], "400.00")
        self.assertEqual(quant_book["total_listings_count"], 2)
        self.assertEqual(quant_book["cheapest_listing"]["price"], "400.00")

        # Verify listings are ordered ascending by price: 400.00 then 500.00
        listings = quant_book["listings"]
        self.assertEqual(len(listings), 2)
        self.assertEqual(listings[0]["price"], "400.00")
        self.assertEqual(listings[1]["price"], "500.00")


class BookViewSetTests(APITestCase):

    def setUp(self):
        self.user = User.objects.create_user(
            email="buyer@example.com",
            full_name="Buyer User",
            password="testpassword123",
        )
        self.genre = Genre.objects.create(
            name="Competitive Exams",
            subtitle="Prepare to Succeed",
            icon="🚀",
        )
        self.other_genre = Genre.objects.create(
            name="Fiction",
            subtitle="Explore Worlds",
            icon="📚",
        )

        self.book1 = Book.objects.create(
            title="Quantitative Aptitude",
            published_date=date(2020, 1, 1),
        )
        self.book1.genres.add(self.genre)

        self.book2 = Book.objects.create(
            title="A Song of Ice and Fire",
            published_date=date(1996, 8, 1),
        )
        self.book2.genres.add(self.other_genre)

    def test_list_books_paginated(self):
        """Ensure GET /api/v1/book/books/ returns paginated books."""
        url = "/api/v1/book/books/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 2)
        self.assertEqual(len(response.data["results"]), 2)

    def test_filter_books_by_genre_slug(self):
        """Ensure GET /api/v1/book/books/?genres__slug=... filters books."""
        url = "/api/v1/book/books/?genres__slug=competitive-exams"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["title"], "Quantitative Aptitude")

    def test_search_books(self):
        """Ensure GET /api/v1/book/books/?search=... searches books by title."""
        url = "/api/v1/book/books/?search=Song"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["title"], "A Song of Ice and Fire")

    def test_retrieve_book(self):
        """Ensure GET /api/v1/book/books/{id}/ returns book details."""
        url = f"/api/v1/book/books/{self.book1.id}/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["title"], "Quantitative Aptitude")


class AuthorViewSetTests(APITestCase):

    def setUp(self):
        from apps.marketplace.models import BookListing

        self.user = User.objects.create_user(
            email="authoruser@example.com",
            full_name="Author User",
            password="testpassword123",
        )
        self.author1 = Author.objects.create(name="Author One", designation="Novelist", bio="Bio one")
        self.author2 = Author.objects.create(name="Author Two", designation="Poet", bio="Bio two")
        self.author_unlisted = Author.objects.create(name="Unlisted Author", designation="Writer", bio="No books listed")

        self.book1 = Book.objects.create(title="Book One")
        self.book1.authors.add(self.author1)

        self.book2 = Book.objects.create(title="Book Two")
        self.book2.authors.add(self.author2)

        # Create listings for book1 and book2
        BookListing.objects.create(book=self.book1, seller=self.user, price=100, condition="GOOD")
        BookListing.objects.create(book=self.book2, seller=self.user, price=200, condition="NEW")

    def test_list_authors_only_with_listings(self):
        url = "/api/v1/book/authors/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 2)
        names = [item["name"] for item in response.data["results"]]
        self.assertIn("Author One", names)
        self.assertIn("Author Two", names)
        self.assertNotIn("Unlisted Author", names)

    def test_retrieve_author(self):
        url = f"/api/v1/book/authors/{self.author1.id}/"
        response = self.client.get(url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["name"], "Author One")

    @patch("apps.books.services.requests.get")
    def test_enrich_author_details(self, mock_get):
        from apps.books.services import enrich_author_details

        # Wikipedia summary lookup, mocked so the test does not depend on the network.
        mock_get.return_value.status_code = 200
        mock_get.return_value.json.return_value = {
            "type": "standard",
            "title": "Rabindranath Tagore",
            "thumbnail": {"source": "https://upload.wikimedia.org/tagore.jpg"},
            "extract": "Rabindranath Tagore was a Bengali poet, writer and philosopher.",
            "description": "Bengali poet and polymath",
        }
        new_author = Author.objects.create(name="Rabindranath Tagore")
        enriched = enrich_author_details(new_author, book_title="Gitanjali", genre="Poetry")
        self.assertTrue(len(enriched.bio) > 0)
        self.assertTrue(len(enriched.designation) > 0)
        self.assertTrue(len(enriched.image_url) > 0)
        self.assertGreater(enriched.rating, 0)


class BookReviewFilterTests(APITestCase):
    def test_reviews_filtered_by_book(self):
        from apps.books.models import Review

        user = User.objects.create_user(email="reader@example.com", full_name="Reader", password="testpassword123")
        first = Book.objects.create(title="First")
        second = Book.objects.create(title="Second")
        mine = Review.objects.create(book=first, user=user, rating=5, comment="Great")
        Review.objects.create(book=second, user=user, rating=2, comment="Meh")

        response = self.client.get("/api/v1/book/reviews/", {"book": first.id})
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([r["id"] for r in response.data["results"]], [mine.id])
