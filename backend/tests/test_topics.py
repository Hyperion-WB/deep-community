from sqlalchemy import create_engine, select, text
from app.models.post import Post
from app.routers.posts import topic_filter, topic_name


def test_topics_are_exact_case_insensitive_and_literal():
    with create_engine("sqlite://").begin() as conn:
        conn.execute(text("CREATE TABLE posts(tags TEXT)"))
        conn.execute(text("INSERT INTO posts VALUES ('C,C++'), ('C#'), ('Go,X_Y'), ('XAY')"))
        def hits(topic):
            return conn.scalars(select(Post.tags).where(topic_filter([topic_name(topic)]))).all()
        assert hits(" #c ") == ["C,C++"]
        assert hits("x_y") == ["Go,X_Y"]
